use crate::commands::pending_registry::{start_or_reject, stop_or_mark_pending};
use crate::commands::remote_watch::{self, RemoteWatchMap, RemoteWork, Slot};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::Mutex;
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

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StatusEvent {
    pub(crate) id: String,
    pub(crate) event: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) tool_target: Option<String>,
}

/// One parsed line from the status file. "subagent_start"/"subagent_done",
/// "workflow_start"/"workflow_done", "monitor_start", "watch_start"/
/// "watch_done", and "scheduled_on"/"scheduled_off" are metadata-only, not
/// status transitions — the frontend's `correlateStatusEvent` must drop them
/// (not blindly forward the raw string as a SessionEvent), instead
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
/// comment for why neither pair is symmetric.
struct ParsedStatusEvent {
    event: String,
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
        tool_target: v.get("tool_target").and_then(|x| x.as_str()).map(String::from),
    })
}

pub(crate) fn status_events(id: &str, lines: &str) -> Vec<StatusEvent> {
    lines
        .lines()
        .filter_map(parse_event)
        .map(|parsed| StatusEvent { id: id.to_string(), event: parsed.event, tool_target: parsed.tool_target })
        .collect()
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
    for event in status_events(id, &buf[..consumed]) {
        let _ = app.emit("status-event", event);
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
pub(crate) fn is_safe_remote_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains("..")
        && path.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '$' | '/' | '.' | '_' | '-'))
}

// SECURITY: `path` is the $HOME-relative expression produced by the frontend
// `remoteStatusFilePath` (e.g. `$HOME/.atelier/status/<id>.jsonl`). The remote
// shell expands `$HOME`; see `remote_watch::poll_script` for the quoting.
#[tauri::command]
pub fn status_watch_remote_start(app: AppHandle, id: String, host: String, path: String) {
    if is_safe_remote_path(&path) {
        remote_watch::start(&app, id, &host, RemoteWork::Status(path));
    }
}

#[tauri::command]
pub fn status_watch_remote_stop(app: AppHandle, id: String) {
    app.state::<RemoteWatchMap>().unregister(&id, Slot::Status);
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
    fn parse_event_carries_tool_target() {
        let parsed =
            parse_event("{\"ts\":1,\"event\":\"watch_start\",\"tool_name\":\"Artifact\",\"tool_target\":\"https://claude.ai/a\"}")
                .unwrap();
        assert_eq!(parsed.tool_target.unwrap(), "https://claude.ai/a");
    }

    #[test]
    fn parse_event_tool_target_absent_when_not_present() {
        assert!(parse_event("{\"ts\":1,\"event\":\"blocked\"}").unwrap().tool_target.is_none());
    }

    #[test]
    fn parse_event_rejects_retired_tool_event() {
        assert!(parse_event("{\"ts\":1,\"event\":\"tool\",\"tool_name\":\"Edit\"}").is_none());
    }

    #[test]
    fn accepts_expected_remote_path() {
        assert!(is_safe_remote_path("$HOME/.atelier/status/abc-123_0.jsonl"));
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
