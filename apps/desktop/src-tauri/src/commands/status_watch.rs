use crate::commands::pending_registry::{start_or_reject, stop_or_mark_pending};
use crate::commands::ssh::{
    check_ssh_output, is_multiplexing_broken, ssh_close_multiplexed, ssh_control_path,
    ssh_run_with_multiplexing_fallback,
};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct StatusWatcherMap {
    pub local: Mutex<HashMap<String, RecommendedWatcher>>,
    // Ids for which `status_watch_stop` ran before the matching
    // `status_watch_start` finished registering its watcher — shares
    // `pending_registry`'s kill-before-start race-avoidance helpers with
    // PtyMap (pty.rs) and TitleWatcherMap (session_title.rs) (a pane can
    // unmount while the watcher setup is still in flight).
    local_pending_stops: Mutex<HashSet<String>>,
}

/// One remote session's shared poll work. Replaces the old design where
/// `status_watch_remote_start`'s status-file tail and
/// `remote_process_tree::remote_shell_watch_start`'s `ps` poll each got
/// their own `thread::spawn` + `sleep(1s)` loop per session — two OS
/// threads per remote agent pane even though both already reuse the same
/// `ssh_control_path(&id)` multiplexed connection. Now both land on the
/// same thread: whichever call registers first creates the entry (and its
/// thread, via `register_remote_work`'s `spawn_thread`), and the other
/// call just fills in its own slot on the entry already there (#491).
pub(crate) struct RemoteSessionWatch {
    stop: Arc<AtomicBool>,
    status_tick: Mutex<Option<Box<dyn FnMut() + Send>>>,
    shell_tick: Mutex<Option<Box<dyn FnMut() + Send>>>,
}

#[derive(Default)]
pub struct RemoteWatchMap {
    pub sessions: Mutex<HashMap<String, Arc<RemoteSessionWatch>>>,
    // Ids for which a status_watch_remote_stop/remote_shell_watch_stop call
    // found no entry yet — its matching start (register_remote_work) is still
    // in flight over a separate async IPC call. Same kill-before-start race
    // pending_registry.rs guards for PtyMap/TitleWatcherMap/the local
    // StatusWatcherMap; without it here, a stop that outraces its start is
    // silently dropped and the eventual start spawns a poll thread nothing
    // will ever signal to stop — orphaning it, and the SSH ControlMaster
    // connection it keeps alive, for good (#514).
    pub pending_stops: Mutex<HashSet<String>>,
}

pub(crate) fn status_slot(w: &RemoteSessionWatch) -> &Mutex<Option<Box<dyn FnMut() + Send>>> {
    &w.status_tick
}

pub(crate) fn shell_slot(w: &RemoteSessionWatch) -> &Mutex<Option<Box<dyn FnMut() + Send>>> {
    &w.shell_tick
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct StatusEvent {
    id: String,
    event: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    tool_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tool_target: Option<String>,
}

/// One parsed line from the status file. "tool" is a metadata-only event
/// written by the PreToolUse hook relay (see status_hook_relay.rs) — it fires
/// for every tool call, not just ones needing permission, so the frontend
/// caches it and correlates it with a later "blocked" event rather than
/// treating it as a status transition on its own. "subagent_start"/
/// "subagent_done", "workflow_start"/"workflow_done", "monitor_start",
/// "watch_start"/"watch_done", and "scheduled_on"/"scheduled_off" are
/// likewise metadata-only, not status transitions — the frontend's
/// `correlateStatusEvent` must drop them (not blindly forward the raw
/// string as a SessionEvent) the same way it treats "tool", instead
/// toggling a `backgroundActivity` source (for all of these except
/// "scheduled_on"/"scheduled_off", which toggle the separate, independent
/// `scheduled` session field instead — see statusEventCorrelation.ts).
/// "monitor_start" has no "monitor_done" counterpart — see
/// status_hook_relay.rs's build_status_lines for why. "watch_start"/
/// "watch_done" and "scheduled_on"/"scheduled_off" DO pair (an artifact
/// "unwatch" call, or a ScheduleWakeup "stop: true" call, is a real
/// completion signal, unlike Monitor's fire-and-forget process), but each
/// pair's "start"/"on" half is sourced from PreToolUse while its "done"/
/// "off" half is sourced from PostToolUse specifically — see that same doc
/// comment for why neither pair is symmetric the way "tool" is.
struct ParsedStatusEvent {
    event: String,
    tool_name: Option<String>,
    tool_target: Option<String>,
}

/// Mirror of the TS parseStatusLine: line -> parsed event, or None.
fn parse_event(line: &str) -> Option<ParsedStatusEvent> {
    let v: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    let e = v.get("event")?.as_str()?;
    if !matches!(
        e,
        "started"
            | "done"
            | "blocked"
            | "tool"
            | "subagent_start"
            | "subagent_done"
            | "workflow_start"
            | "workflow_done"
            | "monitor_start"
            | "watch_start"
            | "watch_done"
            | "scheduled_on"
            | "scheduled_off"
    ) {
        return None;
    }
    Some(ParsedStatusEvent {
        event: e.to_string(),
        tool_name: v.get("tool_name").and_then(|x| x.as_str()).map(String::from),
        tool_target: v.get("tool_target").and_then(|x| x.as_str()).map(String::from),
    })
}

/// Read new bytes from `offset`, emit one status-event per parsed line, update offset.
fn drain(app: &AppHandle, id: &str, path: &PathBuf, offset: &mut u64) {
    let Ok(mut f) = std::fs::File::open(path) else {
        return;
    };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    if len < *offset {
        *offset = 0;
    } // file truncated/replaced
    if f.seek(SeekFrom::Start(*offset)).is_err() {
        return;
    }
    let mut buf = String::new();
    if f.read_to_string(&mut buf).is_err() {
        return;
    }
    // Only consume up to the last newline so a line read mid-append isn't
    // dropped; the rest is reread on the next event from the same offset.
    let Some(idx) = buf.rfind('\n') else {
        return;
    };
    let consumed = idx + 1;
    *offset += consumed as u64;
    for line in buf[..consumed].lines() {
        if let Some(parsed) = parse_event(line) {
            let _ = app.emit(
                "status-event",
                StatusEvent {
                    id: id.to_string(),
                    event: parsed.event,
                    tool_name: parsed.tool_name,
                    tool_target: parsed.tool_target,
                },
            );
        }
    }
}

/// Resolve the local status-file path for a session id under the app cache dir.
fn local_status_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("status");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{}.jsonl", id.replace(':', "_"))))
}

#[tauri::command]
pub fn status_watch_start(app: AppHandle, id: String) -> Result<String, String> {
    let path = local_status_path(&app, &id)?;
    let _ = std::fs::write(&path, b""); // truncate stale file from a prior session
    let mut offset: u64 = 0;
    let app_c = app.clone();
    let id_c = id.clone();
    let path_c = path.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            if matches!(ev.kind, EventKind::Modify(_) | EventKind::Create(_)) {
                drain(&app_c, &id_c, &path_c, &mut offset);
            }
        }
    })
    .map_err(|e| e.to_string())?;
    watcher.watch(&path, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;

    let map = app.state::<StatusWatcherMap>();
    let mut local = map.local.lock().unwrap_or_else(|e| e.into_inner());
    let mut pending = map.local_pending_stops.lock().unwrap_or_else(|e| e.into_inner());
    let _ = start_or_reject(&mut local, &mut pending, id, watcher);
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn status_watch_stop(app: AppHandle, id: String) {
    let map = app.state::<StatusWatcherMap>();
    {
        let mut local = map.local.lock().unwrap_or_else(|e| e.into_inner());
        let mut pending = map.local_pending_stops.lock().unwrap_or_else(|e| e.into_inner());
        stop_or_mark_pending(&mut local, &mut pending, &id);
    }
    if let Ok(p) = local_status_path(&app, &id) {
        let _ = std::fs::remove_file(p);
    }
}

/// The remote status path is app-generated as `$HOME/.atelier/status/<id>.jsonl`
/// (colon-sanitized id). Reject anything outside that safe alphabet so an IPC
/// caller cannot inject shell metacharacters into the remote command.
/// `pub(crate)`: also used by commands::remote_process_tree to validate the
/// remote root-pid marker path, which is app-generated the same way.
pub(crate) fn is_safe_remote_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains("..")
        && path.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '$' | '/' | '.' | '_' | '-'))
}

/// Runs `remote_cmd` multiplexed against `control_path`, falling back to a
/// plain (non-multiplexed) connection on a broken ControlMaster socket — the
/// same detect-and-fallback as `remote_ls_blocking` (ssh.rs, #417/#419),
/// via the shared `ssh_run_with_multiplexing_fallback` so a broken local ssh
/// install is only diagnosed once process-wide instead of failing every 1s
/// poll tick (#418, #420).
fn ssh_run_multiplexed(host: &str, remote_cmd: &str, control_path: &std::path::Path) -> Result<Vec<u8>, String> {
    let output = ssh_run_with_multiplexing_fallback(host, remote_cmd, control_path)?;
    check_ssh_output(&output)?;
    Ok(output.stdout)
}

/// Once multiplexing has latched broken, the fallback pays a full connection
/// and re-auth per tick instead of reusing a multiplexed one — back the
/// cadence off so a broken local ssh install doesn't churn a fresh ssh
/// process every second for the life of the watch (#418, #420). Takes the
/// latch state as a parameter (rather than reading `is_multiplexing_broken()`
/// itself) so the 5s-vs-1s choice is a pure, directly testable function.
/// `pub(crate)`: also used by commands::remote_process_tree, which must poll
/// at the exact same cadence rather than compounding a second interval onto
/// the same SSH multiplex (#447's acceptance criteria).
pub(crate) fn poll_interval(multiplexing_broken: bool) -> std::time::Duration {
    if multiplexing_broken {
        std::time::Duration::from_secs(5)
    } else {
        std::time::Duration::from_secs(1)
    }
}

/// Registers `tick` into the `field`-selected slot (`status_slot`/
/// `shell_slot`) of `id`'s shared `RemoteSessionWatch`, creating the entry
/// if none exists yet for `id`. `spawn_thread` runs exactly once — only when
/// this call creates a genuinely new entry — so the second of the two
/// call-sites to register for the same id lands its tick on the thread the
/// first one already spawned instead of starting a second one. Re-
/// registering the same slot on an existing entry (a restart without an
/// intervening stop) just replaces the closure in place; the shared thread
/// and its SSH connection are left running.
///
/// `pending_stops` is checked (and consumed) under the SAME lock acquisition
/// as the insert, exactly like PtyMap's pending_kills: a stop that raced
/// ahead of this id's first registration (see unregister_remote_work) means
/// the entry this call would otherwise create — and the poll thread
/// `spawn_thread` would start — must instead be torn down immediately rather
/// than left running with nothing left to ever signal it.
pub(crate) fn register_remote_work(
    map: &Mutex<HashMap<String, Arc<RemoteSessionWatch>>>,
    pending_stops: &Mutex<HashSet<String>>,
    id: &str,
    field: fn(&RemoteSessionWatch) -> &Mutex<Option<Box<dyn FnMut() + Send>>>,
    tick: Box<dyn FnMut() + Send>,
    spawn_thread: impl FnOnce(Arc<RemoteSessionWatch>),
) {
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    let is_new = !guard.contains_key(id);
    let watch = guard
        .entry(id.to_string())
        .or_insert_with(|| {
            Arc::new(RemoteSessionWatch {
                stop: Arc::new(AtomicBool::new(false)),
                status_tick: Mutex::new(None),
                shell_tick: Mutex::new(None),
            })
        })
        .clone();
    *field(&watch).lock().unwrap_or_else(|e| e.into_inner()) = Some(tick);
    if is_new {
        if pending_stops.lock().unwrap_or_else(|e| e.into_inner()).remove(id) {
            watch.stop.store(true, Ordering::Relaxed);
            guard.remove(id);
            return;
        }
        spawn_thread(watch);
    }
}

/// Clears the `field`-selected slot for `id`. Once both slots are empty (the
/// other watcher isn't running, or has already stopped too) the session's
/// shared poll thread is signalled to stop and the entry is dropped —
/// mirroring the old per-watcher stop, but shared across both slots so
/// stopping one doesn't kill a thread the other slot still needs.
///
/// An id with no entry yet means its start is still in flight over a
/// separate async IPC call — remembered in `pending_stops` (checked and
/// consumed by register_remote_work under the same lock as its insert) so
/// the eventual registration tears itself down instead of leaking a poll
/// thread — and the SSH ControlMaster connection it keeps alive — forever.
pub(crate) fn unregister_remote_work(
    map: &Mutex<HashMap<String, Arc<RemoteSessionWatch>>>,
    pending_stops: &Mutex<HashSet<String>>,
    id: &str,
    field: fn(&RemoteSessionWatch) -> &Mutex<Option<Box<dyn FnMut() + Send>>>,
) {
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    let Some(watch) = guard.get(id) else {
        pending_stops.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string());
        return;
    };
    *field(watch).lock().unwrap_or_else(|e| e.into_inner()) = None;
    let both_empty = watch.status_tick.lock().unwrap_or_else(|e| e.into_inner()).is_none()
        && watch.shell_tick.lock().unwrap_or_else(|e| e.into_inner()).is_none();
    if both_empty {
        watch.stop.store(true, Ordering::Relaxed);
        guard.remove(id);
    }
}

/// The shared per-remote-session poll thread: at the 1s/5s backoff cadence
/// (`poll_interval`), runs whichever of `status_tick`/`shell_tick` is
/// currently registered (either, both, or briefly neither, if one slot's
/// owner stopped just as the other's start call is mid-registration), until
/// `stop` is set — then closes the multiplexed SSH connection (unless
/// multiplexing has already latched broken process-wide, in which case
/// there's no real multiplexed connection left to close).
pub(crate) fn spawn_combined_poll_thread(host: String, control_path: PathBuf, watch: Arc<RemoteSessionWatch>) {
    std::thread::spawn(move || {
        while !watch.stop.load(Ordering::Relaxed) {
            if let Some(tick) = watch.status_tick.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
                tick();
            }
            if let Some(tick) = watch.shell_tick.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
                tick();
            }
            std::thread::sleep(poll_interval(is_multiplexing_broken()));
        }
        if !is_multiplexing_broken() {
            let _ = ssh_close_multiplexed(&host, &control_path);
        }
    });
}

// SECURITY: `path` is the $HOME-relative expression produced by the frontend
// `remoteStatusFilePath` (e.g. `$HOME/.atelier/status/<id>.jsonl`). It is
// interpolated UNQUOTED so the remote shell expands `$HOME`. The id segment is
// colon-sanitised and app-controlled (no shell metacharacters), and `host` is
// passed as a separate ssh arg (never shell-concatenated). Do NOT quote `path` —
// quoting would prevent `$HOME` expansion.
#[tauri::command]
pub fn status_watch_remote_start(app: AppHandle, id: String, host: String, path: String) {
    if !is_safe_remote_path(&path) {
        return; // refuse to poll an unexpected/unsafe remote path
    }
    let control_path = ssh_control_path(&id);

    // Best-effort: start from a clean file so a prior run doesn't replay.
    // Run off this call's thread (a side effect that shouldn't block the
    // command handler) regardless of whether the shared poll thread already
    // exists for this id. stderr is discarded (as the tail poll below
    // already does) so remote shell noise on this command can't trip the
    // stale-socket detector.
    let setup_host = host.clone();
    let setup_control_path = control_path.clone();
    let setup_path = path.clone();
    std::thread::spawn(move || {
        let _ = ssh_run_multiplexed(
            &setup_host,
            &format!("{{ mkdir -p \"$(dirname {p})\" && : > {p}; }} 2>/dev/null", p = setup_path),
            &setup_control_path,
        );
    });

    let mut offset: u64 = 0;
    let tick_host = host.clone();
    let tick_control_path = control_path.clone();
    let app_c = app.clone();
    let id_c = id.clone();
    let tick: Box<dyn FnMut() + Send> = Box::new(move || {
        // tail -c +N is 1-based, so request from offset+1.
        let cmd = format!("tail -c +{} {} 2>/dev/null", offset + 1, path);
        if let Ok(bytes) = ssh_run_multiplexed(&tick_host, &cmd, &tick_control_path) {
            // Only consume up to the last newline so a line read mid-append
            // isn't dropped; the rest is reread next tick from the same offset.
            if let Some(idx) = bytes.iter().rposition(|&b| b == b'\n') {
                let consumed = idx + 1;
                offset += consumed as u64;
                let chunk = String::from_utf8_lossy(&bytes[..consumed]);
                for line in chunk.lines() {
                    if let Some(parsed) = parse_event(line) {
                        let _ = app_c.emit(
                            "status-event",
                            StatusEvent {
                                id: id_c.clone(),
                                event: parsed.event,
                                tool_name: parsed.tool_name,
                                tool_target: parsed.tool_target,
                            },
                        );
                    }
                }
            }
        }
    });

    let map = app.state::<RemoteWatchMap>();
    register_remote_work(&map.sessions, &map.pending_stops, &id, status_slot, tick, move |watch| {
        spawn_combined_poll_thread(host, control_path, watch);
    });
}

#[tauri::command]
pub fn status_watch_remote_stop(app: AppHandle, id: String) {
    let map = app.state::<RemoteWatchMap>();
    unregister_remote_work(&map.sessions, &map.pending_stops, &id, status_slot);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_event_maps_and_rejects() {
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"started\"}").unwrap().event, "started");
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"done\"}").unwrap().event, "done");
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"blocked\"}").unwrap().event, "blocked");
        assert!(parse_event("garbage").is_none());
        assert!(parse_event("{\"event\":\"nope\"}").is_none());
    }

    #[test]
    fn parse_event_accepts_subagent_start_and_done() {
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"subagent_start\"}").unwrap().event, "subagent_start");
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"subagent_done\"}").unwrap().event, "subagent_done");
    }

    #[test]
    fn parse_event_accepts_workflow_start_and_done() {
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"workflow_start\"}").unwrap().event, "workflow_start");
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"workflow_done\"}").unwrap().event, "workflow_done");
    }

    #[test]
    fn parse_event_accepts_monitor_start() {
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"monitor_start\"}").unwrap().event, "monitor_start");
    }

    #[test]
    fn parse_event_accepts_watch_start_and_done() {
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"watch_start\"}").unwrap().event, "watch_start");
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"watch_done\"}").unwrap().event, "watch_done");
    }

    #[test]
    fn parse_event_accepts_scheduled_on_and_off() {
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"scheduled_on\"}").unwrap().event, "scheduled_on");
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"scheduled_off\"}").unwrap().event, "scheduled_off");
    }

    #[test]
    fn parse_event_accepts_tool_event_with_name_and_target() {
        let parsed = parse_event("{\"ts\":1,\"event\":\"tool\",\"tool_name\":\"Edit\",\"tool_target\":\"foo.rs\"}").unwrap();
        assert_eq!(parsed.event, "tool");
        assert_eq!(parsed.tool_name.unwrap(), "Edit");
        assert_eq!(parsed.tool_target.unwrap(), "foo.rs");
    }

    #[test]
    fn parse_event_tool_data_absent_when_not_present() {
        let parsed = parse_event("{\"ts\":1,\"event\":\"blocked\"}").unwrap();
        assert!(parsed.tool_name.is_none());
        assert!(parsed.tool_target.is_none());
    }

    #[test]
    fn accepts_expected_remote_path() {
        assert!(is_safe_remote_path("$HOME/.atelier/status/abc-123_0.jsonl"));
    }

    #[test]
    fn poll_interval_is_1s_when_multiplexing_is_healthy() {
        assert_eq!(poll_interval(false), std::time::Duration::from_secs(1));
    }

    #[test]
    fn poll_interval_backs_off_to_5s_once_multiplexing_is_broken() {
        assert_eq!(poll_interval(true), std::time::Duration::from_secs(5));
    }

    #[test]
    fn rejects_shell_metacharacters_and_empty() {
        assert!(!is_safe_remote_path(""));
        assert!(!is_safe_remote_path("$HOME/x; rm -rf ~"));
        assert!(!is_safe_remote_path("$(touch pwned)"));
        assert!(!is_safe_remote_path("a`b`"));
        assert!(!is_safe_remote_path("a|b"));
        assert!(!is_safe_remote_path("a b"));
        assert!(!is_safe_remote_path("$HOME/../etc/x"));
    }

    // #491: the second call-site to register work for an id (status or
    // shell, whichever comes second) must land on the entry the first one
    // already created rather than spawning a second thread.
    #[test]
    fn register_remote_work_spawns_the_thread_only_for_a_new_entry() {
        let map: Mutex<HashMap<String, Arc<RemoteSessionWatch>>> = Mutex::new(HashMap::new());
        let pending: Mutex<HashSet<String>> = Mutex::new(HashSet::new());
        let spawn_calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));

        let calls = spawn_calls.clone();
        register_remote_work(&map, &pending, "a", status_slot, Box::new(|| {}), move |_watch| {
            calls.fetch_add(1, Ordering::Relaxed);
        });
        assert_eq!(spawn_calls.load(Ordering::Relaxed), 1);

        let calls = spawn_calls.clone();
        register_remote_work(&map, &pending, "a", shell_slot, Box::new(|| {}), move |_watch| {
            calls.fetch_add(1, Ordering::Relaxed);
        });
        assert_eq!(
            spawn_calls.load(Ordering::Relaxed),
            1,
            "the second slot registered for an id must reuse the existing entry, not spawn a second thread"
        );

        let guard = map.lock().unwrap();
        let watch = guard.get("a").unwrap();
        assert!(watch.status_tick.lock().unwrap().is_some());
        assert!(watch.shell_tick.lock().unwrap().is_some());
    }

    #[test]
    fn register_remote_work_on_an_existing_slot_replaces_the_closure_in_place() {
        let map: Mutex<HashMap<String, Arc<RemoteSessionWatch>>> = Mutex::new(HashMap::new());
        let pending: Mutex<HashSet<String>> = Mutex::new(HashSet::new());
        register_remote_work(&map, &pending, "a", status_slot, Box::new(|| {}), |_watch| {});

        // A restart without an intervening stop must not tear down and
        // recreate the shared entry/thread.
        register_remote_work(&map, &pending, "a", status_slot, Box::new(|| {}), |_watch| {
            panic!("must not spawn a second thread for an id that already has an entry");
        });

        assert_eq!(map.lock().unwrap().len(), 1);
    }

    #[test]
    fn unregister_remote_work_keeps_the_entry_alive_while_the_other_slot_is_still_registered() {
        let map: Mutex<HashMap<String, Arc<RemoteSessionWatch>>> = Mutex::new(HashMap::new());
        let pending: Mutex<HashSet<String>> = Mutex::new(HashSet::new());
        register_remote_work(&map, &pending, "a", status_slot, Box::new(|| {}), |_watch| {});
        register_remote_work(&map, &pending, "a", shell_slot, Box::new(|| {}), |_watch| {});

        unregister_remote_work(&map, &pending, "a", status_slot);

        let guard = map.lock().unwrap();
        let watch = guard.get("a").expect("entry must survive while the shell slot is still registered");
        assert!(!watch.stop.load(Ordering::Relaxed));
        assert!(watch.status_tick.lock().unwrap().is_none());
        assert!(watch.shell_tick.lock().unwrap().is_some());
    }

    #[test]
    fn unregister_remote_work_stops_and_removes_the_entry_once_both_slots_are_empty() {
        let map: Mutex<HashMap<String, Arc<RemoteSessionWatch>>> = Mutex::new(HashMap::new());
        let pending: Mutex<HashSet<String>> = Mutex::new(HashSet::new());
        register_remote_work(&map, &pending, "a", status_slot, Box::new(|| {}), |_watch| {});
        let stop_flag = map.lock().unwrap().get("a").unwrap().stop.clone();

        unregister_remote_work(&map, &pending, "a", status_slot);

        assert!(stop_flag.load(Ordering::Relaxed), "the shared thread must be signalled to stop");
        assert!(!map.lock().unwrap().contains_key("a"));
    }

    // A stop for an id with no entry yet means its start is still in flight
    // over a separate async IPC call — it must be remembered, not dropped.
    #[test]
    fn unregister_remote_work_on_an_unknown_id_remembers_it_as_a_pending_stop() {
        let map: Mutex<HashMap<String, Arc<RemoteSessionWatch>>> = Mutex::new(HashMap::new());
        let pending: Mutex<HashSet<String>> = Mutex::new(HashSet::new());
        unregister_remote_work(&map, &pending, "nope", status_slot);
        assert!(map.lock().unwrap().is_empty());
        assert!(pending.lock().unwrap().contains("nope"));
    }

    #[test]
    fn unregister_remote_work_does_not_affect_a_different_id() {
        let map: Mutex<HashMap<String, Arc<RemoteSessionWatch>>> = Mutex::new(HashMap::new());
        let pending: Mutex<HashSet<String>> = Mutex::new(HashSet::new());
        register_remote_work(&map, &pending, "a", status_slot, Box::new(|| {}), |_watch| {});
        register_remote_work(&map, &pending, "b", status_slot, Box::new(|| {}), |_watch| {});

        unregister_remote_work(&map, &pending, "a", status_slot);

        assert!(!map.lock().unwrap().contains_key("a"));
        assert!(map.lock().unwrap().contains_key("b"));
    }

    // The bug this pending_stops guard fixes: a stop that arrives before its
    // matching start (two separate async IPC calls, no ordering guarantee —
    // a pane closed almost immediately after opening) must not leave the
    // eventual start's poll thread running with nothing left to ever signal
    // it. Before this guard, unregister on an unknown id was a silent no-op
    // and the following register would spawn a thread + hold its SSH
    // ControlMaster connection open forever.
    #[test]
    fn a_stop_that_races_ahead_of_its_start_is_honored_not_dropped() {
        let map: Mutex<HashMap<String, Arc<RemoteSessionWatch>>> = Mutex::new(HashMap::new());
        let pending: Mutex<HashSet<String>> = Mutex::new(HashSet::new());
        let spawn_calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));

        // Stop arrives first — nothing registered yet for this id.
        unregister_remote_work(&map, &pending, "a", status_slot);
        assert!(pending.lock().unwrap().contains("a"));

        // The matching start arrives after — must tear itself down instead
        // of spawning a poll thread nothing will ever stop.
        let calls = spawn_calls.clone();
        register_remote_work(&map, &pending, "a", status_slot, Box::new(|| {}), move |_watch| {
            calls.fetch_add(1, Ordering::Relaxed);
        });

        assert_eq!(spawn_calls.load(Ordering::Relaxed), 0, "must not spawn a poll thread for a pending-stopped id");
        assert!(!map.lock().unwrap().contains_key("a"), "must not leave a live, unreachable entry");
        assert!(pending.lock().unwrap().is_empty(), "the pending stop must be consumed, not left to leak");
    }

    // The other registration order for the same race: shell_watch's start
    // can be the one that arrives after a stop raced ahead of it, not just
    // status_watch's — both call-sites share this guard.
    #[test]
    fn a_stop_that_races_ahead_of_the_shell_slots_start_is_also_honored() {
        let map: Mutex<HashMap<String, Arc<RemoteSessionWatch>>> = Mutex::new(HashMap::new());
        let pending: Mutex<HashSet<String>> = Mutex::new(HashSet::new());
        let spawn_calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));

        unregister_remote_work(&map, &pending, "a", shell_slot);

        let calls = spawn_calls.clone();
        register_remote_work(&map, &pending, "a", shell_slot, Box::new(|| {}), move |_watch| {
            calls.fetch_add(1, Ordering::Relaxed);
        });

        assert_eq!(spawn_calls.load(Ordering::Relaxed), 0);
        assert!(!map.lock().unwrap().contains_key("a"));
    }

    // Regression for the local kill-before-start race, exercised through the
    // real start_or_reject/stop_or_mark_pending calls status_watch_start/stop
    // make (the generic race property itself is proven once in
    // pending_registry's own tests): a stop that arrives before a watcher is
    // registered must be remembered, and the eventual insert must be rejected
    // instead of leaving an orphaned watcher registered.
    #[test]
    fn local_stop_before_start_is_remembered_and_start_drops_the_watcher() {
        let map = StatusWatcherMap::default();
        let mut local = map.local.lock().unwrap();
        let mut pending = map.local_pending_stops.lock().unwrap();

        // stop() runs first: nothing registered yet for this id.
        assert!(stop_or_mark_pending(&mut local, &mut pending, "a").is_none());

        // start()'s insert-time check must find the pending stop and refuse
        // to leave the watcher live.
        let watcher = notify::recommended_watcher(|_res: notify::Result<notify::Event>| {}).unwrap();
        let _ = start_or_reject(&mut local, &mut pending, "a".to_string(), watcher);

        assert!(!local.contains_key("a"));
        assert!(pending.is_empty());
    }

    #[test]
    fn local_start_without_a_pending_stop_inserts_normally() {
        let map = StatusWatcherMap::default();
        let mut local = map.local.lock().unwrap();
        let mut pending = map.local_pending_stops.lock().unwrap();
        let watcher = notify::recommended_watcher(|_res: notify::Result<notify::Event>| {}).unwrap();
        let _ = start_or_reject(&mut local, &mut pending, "a".to_string(), watcher);
        assert!(local.contains_key("a"));
    }
}
