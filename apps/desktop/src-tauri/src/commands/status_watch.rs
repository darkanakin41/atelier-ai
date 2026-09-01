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
    pub remote: Mutex<HashMap<String, Arc<AtomicBool>>>,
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

/// Displaces (stopping) any prior watch registered for `id` in `map`, then
/// registers `stop` in its place. Shared by every remote poll-thread watcher
/// (this module's `status_watch_remote_start`,
/// `commands::remote_process_tree::remote_shell_watch_start`) so a fresh
/// start for the same id can never leave the old thread polling forever with
/// an orphaned flag no one else can set.
pub(crate) fn displace_remote_watch(map: &Mutex<HashMap<String, Arc<AtomicBool>>>, id: &str, stop: Arc<AtomicBool>) {
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(old) = guard.insert(id.to_string(), stop) {
        old.store(true, Ordering::Relaxed);
    }
}

/// Spawns the stop-flag-driven poll-thread lifecycle every remote watcher
/// uses: run `setup` once (off the IPC thread — e.g. a best-effort remote
/// side-effect that shouldn't block the command handler), then `tick` at the
/// shared 1s/5s backoff cadence (`poll_interval`) until `stop` is set, then
/// close the multiplexed SSH connection (unless multiplexing has already
/// latched broken process-wide, in which case there's no real multiplexed
/// connection left to close). `tick`/`setup` receive nothing — each closes
/// over whatever per-poll state (an `offset`, a precomputed command string)
/// its own caller needs.
pub(crate) fn spawn_remote_poll_thread(
    host: String,
    control_path: PathBuf,
    stop: Arc<AtomicBool>,
    setup: impl FnOnce() + Send + 'static,
    mut tick: impl FnMut() + Send + 'static,
) {
    std::thread::spawn(move || {
        setup();
        while !stop.load(Ordering::Relaxed) {
            tick();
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
    let stop = Arc::new(AtomicBool::new(false));
    {
        let map = app.state::<StatusWatcherMap>();
        displace_remote_watch(&map.remote, &id, stop.clone());
    }
    let control_path = ssh_control_path(&id);
    let mut offset: u64 = 0;
    let setup_host = host.clone();
    let setup_control_path = control_path.clone();
    let setup_path = path.clone();
    let tick_host = host.clone();
    let tick_control_path = control_path.clone();
    spawn_remote_poll_thread(
        host,
        control_path,
        stop,
        move || {
            // Best-effort: start from a clean file so a prior run doesn't
            // replay. stderr is discarded (as the tail poll below already
            // does) so remote shell noise on this command can't trip the
            // stale-socket detector.
            let _ = ssh_run_multiplexed(
                &setup_host,
                &format!("{{ mkdir -p \"$(dirname {p})\" && : > {p}; }} 2>/dev/null", p = setup_path),
                &setup_control_path,
            );
        },
        move || {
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
                            let _ = app.emit(
                                "status-event",
                                StatusEvent {
                                    id: id.clone(),
                                    event: parsed.event,
                                    tool_name: parsed.tool_name,
                                    tool_target: parsed.tool_target,
                                },
                            );
                        }
                    }
                }
            }
        },
    );
}

#[tauri::command]
pub fn status_watch_remote_stop(app: AppHandle, id: String) {
    if let Some(flag) = app
        .state::<StatusWatcherMap>()
        .remote
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id)
    {
        flag.store(true, Ordering::Relaxed);
    }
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

    // Mirrors the map-mutation logic in status_watch_remote_start: inserting a
    // new watch for an id that already has one must stop the displaced one,
    // otherwise its thread polls forever with a flag nothing can set again.
    #[test]
    fn remote_start_stops_the_previously_displaced_watch() {
        let map = StatusWatcherMap::default();
        let old_stop = Arc::new(AtomicBool::new(false));
        displace_remote_watch(&map.remote, "a", old_stop.clone());

        let new_stop = Arc::new(AtomicBool::new(false));
        displace_remote_watch(&map.remote, "a", new_stop.clone());

        assert!(old_stop.load(Ordering::Relaxed), "displaced watch must be flagged stopped");
        assert!(!new_stop.load(Ordering::Relaxed), "the new watch must not be flagged stopped");
    }

    #[test]
    fn displace_remote_watch_registers_the_first_watch_with_nothing_to_displace() {
        let map = StatusWatcherMap::default();
        let stop = Arc::new(AtomicBool::new(false));
        displace_remote_watch(&map.remote, "a", stop.clone());

        assert!(!stop.load(Ordering::Relaxed), "a freshly registered watch must not be flagged stopped");
        assert!(map.remote.lock().unwrap().contains_key("a"));
    }

    #[test]
    fn displace_remote_watch_does_not_affect_a_different_id() {
        let map = StatusWatcherMap::default();
        let stop_a = Arc::new(AtomicBool::new(false));
        displace_remote_watch(&map.remote, "a", stop_a.clone());

        let stop_b = Arc::new(AtomicBool::new(false));
        displace_remote_watch(&map.remote, "b", stop_b.clone());

        assert!(!stop_a.load(Ordering::Relaxed), "an unrelated id's watch must not be displaced");
        assert!(!stop_b.load(Ordering::Relaxed));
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
