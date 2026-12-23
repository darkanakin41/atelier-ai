use crate::commands::process_tree::{descendant_pids, ProcessRecord};
use crate::commands::remote_watch::{self, RemoteWatchMap, RemoteWork, Slot};
use crate::commands::status_watch::is_safe_remote_path;
use serde::Serialize;
use std::collections::HashMap;
use tauri::{AppHandle, Manager};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RemoteShellEvent {
    pub(crate) id: String,
    pub(crate) pids: Vec<u32>,
    // Lets the frontend detect the root pid changing under it (a stale
    // marker file from a previous run of the same ptyId — the id embeds a
    // persisted sessionId+epoch, so the path is stable across app restarts —
    // observed before this session's own launch script has overwritten it
    // with its own $$) and re-baseline instead of comparing a fresh
    // descendant set against a baseline captured from a foreign process tree.
    pub(crate) root_pid: u32,
}

/// Parses `ps -Ao pid=,ppid=` output, leaving out malformed lines.
pub(crate) fn parse_processes(text: &str) -> Vec<ProcessRecord> {
    text.lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let pid: u32 = parts.next()?.parse().ok()?;
            let ppid: u32 = parts.next()?.parse().ok()?;
            Some(ProcessRecord { pid, ppid: Some(ppid) })
        })
        .collect()
}

/// `None` when the root-pid marker isn't usable, usually because the remote
/// launch script hasn't written it yet. That must not become an event with no
/// pids: the frontend tracker would take it as the session's baseline, and
/// then report the session's own permanent children as background activity.
pub(crate) fn shell_event(id: &str, marker: &str, children_by_ppid: &HashMap<u32, Vec<u32>>) -> Option<RemoteShellEvent> {
    let root_pid: u32 = marker.lines().next()?.trim().parse().ok()?;
    let pids = descendant_pids(children_by_ppid, root_pid).into_iter().collect();
    Some(RemoteShellEvent { id: id.to_string(), pids, root_pid })
}

// SECURITY: root_pid_path is the $HOME-relative expression produced by the
// frontend's `remoteRootPidFilePath` (e.g. `$HOME/.atelier/pid/<id>.pid`),
// app-generated and validated the same way as `status_watch_remote_start`'s.
#[tauri::command]
pub fn remote_shell_watch_start(app: AppHandle, id: String, host: String, root_pid_path: String) {
    if is_safe_remote_path(&root_pid_path) {
        remote_watch::start(&app, id, &host, RemoteWork::Shell(root_pid_path));
    }
}

#[tauri::command]
pub fn remote_shell_watch_stop(app: AppHandle, id: String) {
    app.state::<RemoteWatchMap>().unregister(&id, Slot::Shell);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::process_tree::index_by_ppid;

    fn event(marker: &str, ps: &str) -> Option<RemoteShellEvent> {
        shell_event("a", marker, &index_by_ppid(&parse_processes(ps)))
    }

    #[test]
    fn reports_the_descendants_of_the_marked_root() {
        let mut found = event("100\n", "    1     0\n  100     1\n  200   100\n  300   200\n  400     1\n").unwrap();
        found.pids.sort();
        assert_eq!((found.root_pid, found.pids), (100, vec![200, 300]));
    }

    #[test]
    fn a_missing_empty_or_malformed_marker_is_no_event() {
        for marker in ["", "\n", "abc\n", "-1\n"] {
            assert!(event(marker, "100 1\n").is_none(), "{marker:?}");
        }
    }

    #[test]
    fn skips_a_malformed_process_line_without_failing_the_whole_parse() {
        assert_eq!(parse_processes("100 1\ngarbage\n200 100\n").len(), 2);
    }

    #[test]
    fn a_root_without_children_has_no_pids() {
        assert!(event("100\n", "100 1\n").unwrap().pids.is_empty());
    }
}
