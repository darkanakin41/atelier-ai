use crate::commands::claude_config_dir::local_projects_dir;
use crate::commands::pending_registry::{start_or_reject, stop_or_mark_pending};
use std::io::BufRead;
use std::path::Path;

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

/// Upper bound on the scanned title length. Well above the frontend's ~60-char
/// display truncation — a sane guard against a pathological transcript line
/// being read fully into memory and shipped across the Tauri event.
const MAX_TITLE_LEN: usize = 4096;

#[derive(Default)]
pub struct TitleWatcherMap {
    watchers: std::sync::Mutex<HashMap<String, RecommendedWatcher>>,
    // Ids for which `session_title_watch_stop` ran before the matching
    // `session_title_watch_start` finished registering its watcher — mirrors
    // the kill-before-start fix for PtyMap in pty.rs (a pane can unmount while
    // the watcher setup is still in flight).
    pending_stops: std::sync::Mutex<HashSet<String>>,
}

#[derive(Serialize, Clone)]
struct SessionTitleEvent {
    id: String,
    title: String,
}

fn projects_dir(cwd: &str, config_dir: Option<&str>) -> std::path::PathBuf {
    local_projects_dir(config_dir).join(encode_project_dir(cwd))
}

/// Starts watching the transcript directory for `cwd` for a NEW .jsonl file
/// (one not present at call time), then emits its first user message once
/// found. Silently no-ops if the watch setup can't be resolved —
/// this is a best-effort UX nicety, not a critical path.
#[tauri::command]
pub fn session_title_watch_start(app: AppHandle, id: String, cwd: String, config_dir: Option<String>) {
    let dir = projects_dir(&cwd, config_dir.as_deref());
    let existing: HashSet<OsString> = std::fs::read_dir(&dir)
        .map(|rd| rd.filter_map(|e| e.ok().map(|e| e.file_name())).collect())
        .unwrap_or_default();
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }

    let app_c = app.clone();
    let id_c = id.clone();
    let emitted = Arc::new(AtomicBool::new(false));
    let Ok(mut watcher) = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        if !matches!(ev.kind, EventKind::Create(_) | EventKind::Modify(_)) {
            return;
        }
        if emitted.load(Ordering::Relaxed) {
            return; // title already emitted; ignore subsequent appends
        }
        for path in &ev.paths {
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(name) = path.file_name() else { continue };
            if existing.contains(name) {
                continue; // pre-existing file: not this session's transcript
            }
            if let Some(title) = scan_first_user_message(path) {
                let _ = app_c.emit(
                    "session-title",
                    SessionTitleEvent { id: id_c.clone(), title },
                );
                emitted.store(true, Ordering::Relaxed);
                break;
            }
        }
    }) else {
        return;
    };
    if watcher.watch(&dir, RecursiveMode::NonRecursive).is_err() {
        return;
    }

    // A stop requested before this watcher finished registering drops it
    // (ending the fs watch) instead of leaving it orphaned — check-and-insert
    // under both locks held together so the stop can't be missed.
    let map = app.state::<TitleWatcherMap>();
    let mut watchers = map.watchers.lock().unwrap_or_else(|e| e.into_inner());
    let mut pending = map.pending_stops.lock().unwrap_or_else(|e| e.into_inner());
    let _ = start_or_reject(&mut watchers, &mut pending, id, watcher);
}

#[tauri::command]
pub fn session_title_watch_stop(app: AppHandle, id: String) {
    // Remove the watcher (ending its fs watch); if start() hasn't inserted it
    // yet, mark the id pending-stop so start() drops it the moment it's created.
    let map = app.state::<TitleWatcherMap>();
    let mut watchers = map.watchers.lock().unwrap_or_else(|e| e.into_inner());
    let mut pending = map.pending_stops.lock().unwrap_or_else(|e| e.into_inner());
    stop_or_mark_pending(&mut watchers, &mut pending, &id);
}

/// Claude Code encodes a project's absolute cwd into its transcript directory
/// name by replacing every non-alphanumeric character with `-` (verified
/// against this machine's ~/.claude/projects entries, Claude Code v2.1.191 —
/// no official spec exists for this, hence the table-driven tests below).
pub fn encode_project_dir(cwd: &str) -> String {
    cwd.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

/// Scans a transcript file for the first `{"type":"user","message":{"content":"<non-empty string>"}}`
/// line, skipping any marker/hook lines that precede it. Returns None if no
/// such line exists yet (e.g. content is a content-block array, or the file
/// has no user turn yet).
pub fn scan_first_user_message(path: &Path) -> Option<String> {
    let file = std::fs::File::open(path).ok()?;
    for line in std::io::BufReader::new(file).lines() {
        let Ok(line) = line else { continue };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
        if v.get("type").and_then(|t| t.as_str()) != Some("user") {
            continue;
        }
        if let Some(content) = v
            .get("message")
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str())
        {
            if !content.is_empty() {
                let capped: String = content.chars().take(MAX_TITLE_LEN).collect();
                return Some(capped);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write_temp_jsonl(name: &str, lines: &[&str]) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("session_title_test_{name}.jsonl"));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in lines {
            writeln!(f, "{line}").unwrap();
        }
        path
    }

    #[test]
    fn encodes_windows_drive_path() {
        assert_eq!(
            encode_project_dir(r"G:\projects\node\atelier-ai"),
            "G--projects-node-atelier-ai"
        );
    }

    #[test]
    fn encodes_worktree_path_with_dot_segment() {
        assert_eq!(
            encode_project_dir(r"G:\projects\node\atelier-ai\.claude\worktrees\feat-board-type-indicator"),
            "G--projects-node-atelier-ai--claude-worktrees-feat-board-type-indicator"
        );
    }

    #[test]
    fn encodes_unix_style_path() {
        assert_eq!(encode_project_dir("/home/user/project"), "-home-user-project");
    }

    #[test]
    fn watches_the_profile_projects_dir_when_given_one() {
        assert_eq!(
            projects_dir("/home/user/project", Some("C:\\profiles\\work")),
            std::path::PathBuf::from("C:\\profiles\\work").join("projects").join("-home-user-project")
        );
        assert_eq!(projects_dir("/p", None), local_projects_dir(None).join("-p"));
    }

    #[test]
    fn finds_first_user_message_after_marker_lines() {
        let path = write_temp_jsonl("markers", &[
            r#"{"type":"last-prompt","sessionId":"x"}"#,
            r#"{"type":"mode","mode":"normal"}"#,
            r#"{"parentUuid":null,"attachment":{"type":"hook_success"}}"#,
            r#"{"type":"user","message":{"content":"Fix the bug"}}"#,
        ]);
        assert_eq!(scan_first_user_message(&path), Some("Fix the bug".to_string()));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn skips_array_content_and_empty_content_lines() {
        let path = write_temp_jsonl("skips", &[
            r#"{"type":"user","message":{"content":[{"type":"text","text":"hi"}]}}"#,
            r#"{"type":"user","message":{"content":""}}"#,
            r#"garbage not json"#,
            r#"{"type":"user","message":{"content":"real message"}}"#,
        ]);
        assert_eq!(scan_first_user_message(&path), Some("real message".to_string()));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn returns_content_of_first_user_message_not_last() {
        let path = write_temp_jsonl("multi_user", &[
            r#"{"type":"user","message":{"content":"first user message"}}"#,
            r#"{"type":"assistant","message":{"content":"a reply"}}"#,
            r#"{"type":"user","message":{"content":"second user message"}}"#,
        ]);
        assert_eq!(scan_first_user_message(&path), Some("first user message".to_string()));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn caps_returned_title_length() {
        let long = "x".repeat(MAX_TITLE_LEN + 100);
        let line = format!(r#"{{"type":"user","message":{{"content":"{long}"}}}}"#);
        let path = write_temp_jsonl("cap", &[line.as_str()]);
        let title = scan_first_user_message(&path).unwrap();
        assert_eq!(title.chars().count(), MAX_TITLE_LEN);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn returns_none_when_no_user_message_present() {
        let path = write_temp_jsonl("none", &[r#"{"type":"mode","mode":"normal"}"#]);
        assert_eq!(scan_first_user_message(&path), None);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn returns_none_for_missing_file() {
        assert_eq!(scan_first_user_message(std::path::Path::new("/no/such/file.jsonl")), None);
    }

    // Integration: this module's real watcher map, driven through the shared
    // registry helpers (V = RecommendedWatcher), drops a watcher whose stop
    // arrived before its start rather than leaving it orphaned. The generic
    // race property itself is proven once in pending_registry.
    #[test]
    fn stop_before_start_drops_the_watcher_via_shared_registry() {
        let map = TitleWatcherMap::default();
        let mut watchers = map.watchers.lock().unwrap();
        let mut pending = map.pending_stops.lock().unwrap();

        assert!(stop_or_mark_pending(&mut watchers, &mut pending, "a").is_none());
        assert!(pending.contains("a"));

        let watcher = notify::recommended_watcher(|_res: notify::Result<notify::Event>| {}).unwrap();
        let _ = start_or_reject(&mut watchers, &mut pending, "a".to_string(), watcher);
        assert!(!watchers.contains_key("a"));
        assert!(pending.is_empty());
    }
}
