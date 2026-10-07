use crate::commands::process_tree::{descendant_pids, index_by_ppid, ProcessRecord};
use crate::commands::ssh::{check_ssh_output, ssh_control_path, ssh_run_with_multiplexing_fallback};
use crate::commands::status_watch::{
    is_safe_remote_path, register_remote_work, shell_slot, spawn_combined_poll_thread, unregister_remote_work,
    RemoteWatchMap,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct RemoteShellEvent {
    id: String,
    pids: Vec<u32>,
    // Lets the frontend detect the root pid changing under it (a stale
    // marker file from a previous run of the same ptyId — the id embeds a
    // persisted sessionId+epoch, so the path is stable across app restarts —
    // observed before this session's own launch script has overwritten it
    // with its own $$) and re-baseline instead of comparing a fresh
    // descendant set against a baseline captured from a foreign process tree.
    root_pid: u32,
}

/// Parses the combined `ROOT:<pid>` + `ps -Ao pid=,ppid=` output the poll
/// command below produces. `None` means the root-pid marker hasn't been
/// written yet (the remote launch script hasn't reached that line) or the
/// output is otherwise unusable — the caller treats that as "no data this
/// tick", not an error, since the session may simply still be starting up.
fn parse_remote_snapshot(output: &str) -> Option<(u32, Vec<ProcessRecord>)> {
    let mut lines = output.lines();
    let root_pid: u32 = lines.next()?.strip_prefix("ROOT:")?.trim().parse().ok()?;
    let processes = lines
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let pid: u32 = parts.next()?.parse().ok()?;
            let ppid: u32 = parts.next()?.parse().ok()?;
            Some(ProcessRecord { pid, ppid: Some(ppid) })
        })
        .collect();
    Some((root_pid, processes))
}

/// One round trip: read the root-pid marker (if written yet) and snapshot
/// every remote process's pid/ppid. `2>/dev/null` on the marker read only —
/// a missing marker is the expected pre-launch-script-completion state, not
/// a failure; `ps` itself is expected to always succeed. `root_pid_path` is
/// double-quoted (not single-quoted — that would suppress `$HOME`
/// expansion) so a path containing a space stays one `cat` argument.
fn poll_command(root_pid_path: &str) -> String {
    format!(
        "r=$(cat \"{p}\" 2>/dev/null); if [ -n \"$r\" ]; then echo ROOT:\"$r\"; ps -Ao pid=,ppid=; fi",
        p = root_pid_path
    )
}

// SECURITY: root_pid_path is the $HOME-relative expression produced by the
// frontend's `remoteRootPidFilePath` (e.g. `$HOME/.atelier/pid/<id>.pid`) —
// the same app-generated, colon-sanitized shape as status_watch_remote_start's
// `path`, validated with the same `is_safe_remote_path`. `poll_command`
// double-quotes it (not single-quoted — that would suppress `$HOME`
// expansion) before interpolating it into the remote command. `host` is
// always a separate ssh arg, never shell-concatenated.
#[tauri::command]
pub fn remote_shell_watch_start(app: AppHandle, id: String, host: String, root_pid_path: String) {
    if !is_safe_remote_path(&root_pid_path) {
        return; // refuse to poll an unexpected/unsafe remote path
    }
    // Same ControlPath key (the session id) as status_watch_remote_start uses
    // for this session — for an agent pane (which already has a status
    // watch running) this multiplexes onto that same connection rather than
    // opening a second one. A terminal pane has no other multiplexed
    // connection for this id (its own interactive ssh isn't ControlPath'd at
    // all), so this establishes the one persistent connection the poll
    // itself needs — but every later tick still reuses it via ControlMaster
    // rather than paying for a fresh connection per tick. And for an agent
    // pane, this tick now also lands on the SAME poll thread as
    // status_watch_remote_start's tail tick (registered into the other slot
    // of the same shared `RemoteSessionWatch`, #491) rather than a second
    // thread of its own.
    let control_path = ssh_control_path(&id, &host);
    let cmd = poll_command(&root_pid_path);
    let tick_host = host.clone();
    let tick_control_path = control_path.clone();
    let app_c = app.clone();
    let id_c = id.clone();
    let tick: Box<dyn FnMut() + Send> = Box::new(move || {
        if let Ok(output) = ssh_run_with_multiplexing_fallback(&tick_host, &cmd, &tick_control_path) {
            if check_ssh_output(&output).is_ok() {
                let text = String::from_utf8_lossy(&output.stdout);
                // No emit at all when the marker hasn't been written yet
                // (None) — an empty `pids: []` here would be indistinguishable
                // from "genuinely no descendants" and get captured as the
                // frontend tracker's baseline, permanently misclassifying
                // this session's own soon-to-appear permanent children as
                // background activity once the marker really does land.
                if let Some((root_pid, processes)) = parse_remote_snapshot(&text) {
                    let pids: Vec<u32> =
                        descendant_pids(&index_by_ppid(&processes), root_pid).into_iter().collect();
                    // Emitted every tick (not just on change): the frontend's
                    // baseline/persistence-filter tracker (shared with the
                    // local detector) needs a fresh observation each poll to
                    // confirm a pid survived across consecutive ticks — an
                    // unchanged-raw-list tick still carries that signal.
                    let _ =
                        app_c.emit("remote-shell-children", RemoteShellEvent { id: id_c.clone(), pids, root_pid });
                }
            }
        }
    });

    let map = app.state::<RemoteWatchMap>();
    register_remote_work(&map.sessions, &map.pending_stops, &id, shell_slot, tick, move |watch| {
        spawn_combined_poll_thread(host, control_path, watch);
    });
}

#[tauri::command]
pub fn remote_shell_watch_stop(app: AppHandle, id: String) {
    let map = app.state::<RemoteWatchMap>();
    unregister_remote_work(&map.sessions, &map.pending_stops, &id, shell_slot);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_root_and_process_lines() {
        let output = "ROOT:100\n100 1\n200 100\n300 200\n";
        let (root, processes) = parse_remote_snapshot(output).unwrap();
        assert_eq!(root, 100);
        assert_eq!(processes.len(), 3);
        assert_eq!(processes[1].pid, 200);
        assert_eq!(processes[1].ppid, Some(100));
    }

    #[test]
    fn returns_none_when_the_marker_has_not_been_written_yet() {
        assert!(parse_remote_snapshot("").is_none());
    }

    #[test]
    fn returns_none_for_a_malformed_root_line() {
        assert!(parse_remote_snapshot("not-a-root-line\n100 1\n").is_none());
    }

    #[test]
    fn returns_none_for_a_non_numeric_root_pid() {
        assert!(parse_remote_snapshot("ROOT:abc\n100 1\n").is_none());
    }

    #[test]
    fn skips_a_malformed_process_line_without_failing_the_whole_parse() {
        let output = "ROOT:100\n100 1\ngarbage\n200 100\n";
        let (root, processes) = parse_remote_snapshot(output).unwrap();
        assert_eq!(root, 100);
        assert_eq!(processes.len(), 2);
    }

    #[test]
    fn root_with_no_process_lines_yields_an_empty_process_list() {
        let (root, processes) = parse_remote_snapshot("ROOT:100\n").unwrap();
        assert_eq!(root, 100);
        assert!(processes.is_empty());
    }

    #[test]
    fn poll_command_double_quotes_the_marker_path_so_home_still_expands_but_a_space_is_one_argument() {
        let cmd = poll_command("$HOME/.atelier/pid/abc.pid");
        assert!(cmd.contains("cat \"$HOME/.atelier/pid/abc.pid\""));
        assert!(cmd.contains("ps -Ao pid=,ppid="));
    }
}
