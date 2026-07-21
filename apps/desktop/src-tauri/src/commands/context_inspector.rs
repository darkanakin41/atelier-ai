use crate::commands::pending_registry::{start_or_reject, stop_or_mark_pending};
use crate::commands::session_title::projects_dir;
use std::collections::{HashMap, HashSet};
use std::io::BufRead;
use std::path::Path;

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

const MAX_TURNS: usize = 20;
const MAX_TURN_LEN: usize = 400;
const FILE_PATH_KEYS: &[&str] = &["file_path", "path", "notebook_path"];

#[derive(Default)]
pub struct ContextWatcherMap {
    watchers: std::sync::Mutex<HashMap<String, RecommendedWatcher>>,
    // Mirrors TitleWatcherMap's race handling: a stop that arrives before its
    // matching start finished registering the watcher marks the id pending so
    // the watcher isn't left orphaned once it's created.
    pending_stops: std::sync::Mutex<HashSet<String>>,
}

#[derive(Serialize, Clone)]
struct ContextChangedEvent {
    id: String,
}

#[derive(Serialize, Default, Clone, PartialEq, Debug)]
pub struct ContextTurn {
    role: String,
    text: String,
}

#[derive(Serialize, Default, Clone, PartialEq, Debug)]
pub struct ContextSnapshot {
    turns: Vec<ContextTurn>,
    files: Vec<String>,
}

fn transcript_path(cwd: &str, claude_session_id: &str) -> Option<std::path::PathBuf> {
    projects_dir(cwd).map(|d| d.join(format!("{claude_session_id}.jsonl")))
}

fn truncate(s: &str) -> String {
    if s.chars().count() <= MAX_TURN_LEN {
        return s.to_string();
    }
    let mut t: String = s.chars().take(MAX_TURN_LEN).collect();
    t.push('…');
    t
}

/// Pulls readable text and any tool-referenced file paths out of one content
/// block. Only `text` and `tool_use` blocks carry either; `tool_result` and
/// other block kinds are skipped.
fn extract_block(block: &Value, text: &mut Vec<String>, files: &mut Vec<String>) {
    match block.get("type").and_then(|t| t.as_str()) {
        Some("text") => {
            if let Some(t) = block.get("text").and_then(|t| t.as_str()) {
                if !t.is_empty() {
                    text.push(t.to_string());
                }
            }
        }
        Some("tool_use") => {
            let Some(input) = block.get("input") else { return };
            for key in FILE_PATH_KEYS {
                if let Some(p) = input.get(*key).and_then(|v| v.as_str()) {
                    files.push(p.to_string());
                }
            }
        }
        _ => {}
    }
}

/// `message.content` is either a plain string (older/simple turns) or an
/// array of typed content blocks (text/tool_use/tool_result).
fn extract_turn(content: &Value) -> (String, Vec<String>) {
    let mut text = Vec::new();
    let mut files = Vec::new();
    match content {
        Value::String(s) => text.push(s.clone()),
        Value::Array(blocks) => {
            for block in blocks {
                extract_block(block, &mut text, &mut files);
            }
        }
        _ => {}
    }
    (text.join(" "), files)
}

/// Parses a transcript into its last `MAX_TURNS` user/assistant turns and the
/// distinct file paths referenced by tool_use blocks anywhere in the file.
/// Missing/unreadable files yield an empty snapshot rather than an error —
/// the transcript simply not existing yet (agent not launched) is normal.
pub fn parse_transcript(path: &Path) -> ContextSnapshot {
    let Ok(file) = std::fs::File::open(path) else {
        return ContextSnapshot::default();
    };
    let mut turns = Vec::new();
    let mut files = Vec::new();
    for line in std::io::BufReader::new(file).lines() {
        let Ok(line) = line else { continue };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        let entry_type = v.get("type").and_then(|t| t.as_str());
        if !matches!(entry_type, Some("user") | Some("assistant")) {
            continue;
        }
        let Some(message) = v.get("message") else { continue };
        let role = message
            .get("role")
            .and_then(|r| r.as_str())
            .unwrap_or_else(|| entry_type.unwrap_or("unknown"))
            .to_string();
        let Some(content) = message.get("content") else { continue };
        let (text, turn_files) = extract_turn(content);
        files.extend(turn_files);
        if text.is_empty() {
            continue;
        }
        turns.push(ContextTurn { role, text: truncate(&text) });
    }

    let start = turns.len().saturating_sub(MAX_TURNS);
    let turns = turns[start..].to_vec();

    let mut seen = HashSet::new();
    files.retain(|f| seen.insert(f.clone()));

    ContextSnapshot { turns, files }
}

#[tauri::command]
pub fn read_session_context(cwd: String, claude_session_id: String) -> ContextSnapshot {
    match transcript_path(&cwd, &claude_session_id) {
        Some(path) => parse_transcript(&path),
        None => ContextSnapshot::default(),
    }
}

/// Watches the transcript file's directory for changes to that one file and
/// emits `context-changed` so the frontend can re-fetch via
/// `read_session_context` — the read-parse step stays out of the watcher
/// callback, same split as session_title's scan-on-event design.
#[tauri::command]
pub fn context_watch_start(app: AppHandle, id: String, cwd: String, claude_session_id: String) {
    let Some(path) = transcript_path(&cwd, &claude_session_id) else { return };
    let Some(dir) = path.parent().map(|p| p.to_path_buf()) else { return };
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let target_name = path.file_name().map(|n| n.to_os_string());

    let app_c = app.clone();
    let id_c = id.clone();
    let Ok(mut watcher) = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        if !matches!(ev.kind, EventKind::Create(_) | EventKind::Modify(_)) {
            return;
        }
        let is_target = ev.paths.iter().any(|p| p.file_name() == target_name.as_deref());
        if is_target {
            let _ = app_c.emit("context-changed", ContextChangedEvent { id: id_c.clone() });
        }
    }) else {
        return;
    };
    if watcher.watch(&dir, RecursiveMode::NonRecursive).is_err() {
        return;
    }

    let map = app.state::<ContextWatcherMap>();
    let mut watchers = map.watchers.lock().unwrap_or_else(|e| e.into_inner());
    let mut pending = map.pending_stops.lock().unwrap_or_else(|e| e.into_inner());
    let _ = start_or_reject(&mut watchers, &mut pending, id, watcher);
}

#[tauri::command]
pub fn context_watch_stop(app: AppHandle, id: String) {
    let map = app.state::<ContextWatcherMap>();
    let mut watchers = map.watchers.lock().unwrap_or_else(|e| e.into_inner());
    let mut pending = map.pending_stops.lock().unwrap_or_else(|e| e.into_inner());
    stop_or_mark_pending(&mut watchers, &mut pending, &id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write_temp_jsonl(name: &str, lines: &[&str]) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("context_inspector_test_{name}.jsonl"));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in lines {
            writeln!(f, "{line}").unwrap();
        }
        path
    }

    #[test]
    fn returns_empty_snapshot_for_missing_file() {
        let path = std::env::temp_dir().join("context_inspector_test_does_not_exist.jsonl");
        assert_eq!(parse_transcript(&path), ContextSnapshot::default());
    }

    #[test]
    fn parses_string_content_turns_with_roles() {
        let path = write_temp_jsonl("string_turns", &[
            r#"{"type":"user","message":{"role":"user","content":"Fix the bug"}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":"On it."}}"#,
        ]);
        let snap = parse_transcript(&path);
        assert_eq!(
            snap.turns,
            vec![
                ContextTurn { role: "user".into(), text: "Fix the bug".into() },
                ContextTurn { role: "assistant".into(), text: "On it.".into() },
            ]
        );
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn extracts_text_from_content_block_array() {
        let path = write_temp_jsonl("block_text", &[
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Reading the file"},{"type":"tool_use","name":"Read","input":{"file_path":"/repo/src/lib.rs"}}]}}"#,
        ]);
        let snap = parse_transcript(&path);
        assert_eq!(snap.turns, vec![ContextTurn { role: "assistant".into(), text: "Reading the file".into() }]);
        assert_eq!(snap.files, vec!["/repo/src/lib.rs".to_string()]);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn collects_distinct_file_paths_across_tool_use_keys() {
        let path = write_temp_jsonl("files", &[
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","name":"Edit","input":{"file_path":"/a.rs"}}]}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","name":"Edit","input":{"file_path":"/a.rs"}}]}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","name":"NotebookEdit","input":{"notebook_path":"/b.ipynb"}}]}}"#,
        ]);
        let snap = parse_transcript(&path);
        assert_eq!(snap.files, vec!["/a.rs".to_string(), "/b.ipynb".to_string()]);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn skips_non_user_assistant_entries_and_turns_without_text() {
        let path = write_temp_jsonl("skips", &[
            r#"{"type":"summary","message":{"role":"user","content":"ignored"}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","name":"Read","input":{"file_path":"/x.rs"}}]}}"#,
            r#"garbage not json"#,
            r#"{"type":"user","message":{"role":"user","content":"real message"}}"#,
        ]);
        let snap = parse_transcript(&path);
        assert_eq!(snap.turns, vec![ContextTurn { role: "user".into(), text: "real message".into() }]);
        assert_eq!(snap.files, vec!["/x.rs".to_string()]);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn keeps_only_the_last_max_turns() {
        let lines: Vec<String> = (0..(MAX_TURNS + 5))
            .map(|i| format!(r#"{{"type":"user","message":{{"role":"user","content":"msg {i}"}}}}"#))
            .collect();
        let refs: Vec<&str> = lines.iter().map(|s| s.as_str()).collect();
        let path = write_temp_jsonl("cap_turns", &refs);
        let snap = parse_transcript(&path);
        assert_eq!(snap.turns.len(), MAX_TURNS);
        assert_eq!(snap.turns.first().unwrap().text, "msg 5");
        assert_eq!(snap.turns.last().unwrap().text, format!("msg {}", MAX_TURNS + 4));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn truncates_long_turn_text() {
        let long = "x".repeat(MAX_TURN_LEN + 50);
        let line = format!(r#"{{"type":"user","message":{{"role":"user","content":"{long}"}}}}"#);
        let path = write_temp_jsonl("truncate", &[line.as_str()]);
        let snap = parse_transcript(&path);
        assert_eq!(snap.turns.len(), 1);
        assert_eq!(snap.turns[0].text.chars().count(), MAX_TURN_LEN + 1); // +1 for the '…'
        assert!(snap.turns[0].text.ends_with('…'));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn falls_back_to_entry_type_when_message_role_missing() {
        let path = write_temp_jsonl("no_role", &[
            r#"{"type":"user","message":{"content":"hi"}}"#,
        ]);
        let snap = parse_transcript(&path);
        assert_eq!(snap.turns, vec![ContextTurn { role: "user".into(), text: "hi".into() }]);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn transcript_path_joins_projects_dir_with_claude_session_id() {
        let expected = projects_dir("/some/project").unwrap().join("abc-123.jsonl");
        assert_eq!(transcript_path("/some/project", "abc-123"), Some(expected));
    }

    #[test]
    fn read_session_context_resolves_and_parses_the_transcript_for_a_cwd_and_session_id() {
        let cwd = "/context_inspector_read_test_cwd";
        let claude_session_id = "read_session_context_test_id";
        let dir = projects_dir(cwd).unwrap();
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{claude_session_id}.jsonl"));
        std::fs::write(&path, r#"{"type":"user","message":{"role":"user","content":"hi"}}"#).unwrap();

        let snap = read_session_context(cwd.to_string(), claude_session_id.to_string());
        assert_eq!(snap.turns, vec![ContextTurn { role: "user".into(), text: "hi".into() }]);

        let _ = std::fs::remove_file(&path);
    }

    // Mirrors session_title.rs's equivalent test: proves ContextWatcherMap's
    // own pending_stops set (not just the generic pending_registry helpers)
    // is wired so a stop arriving before its matching start doesn't leak a
    // live watcher.
    #[test]
    fn stop_before_start_drops_the_watcher_via_shared_registry() {
        let map = ContextWatcherMap::default();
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
