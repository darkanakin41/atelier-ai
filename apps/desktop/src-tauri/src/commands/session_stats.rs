use std::fs;
use std::io::{BufRead, Cursor};

use serde::Serialize;
use serde_json::Value;

use super::id_validation::is_safe_id;
use super::usage::{local_projects_dir, parse_file, ssh_capture, DayModel};

/// One Claude session's transcript, summarised for the per-pane stat chip.
/// `days` reuses the Usage ledger's own parser so a pane's tokens/cost always
/// agree with the ledger row for the same session.
#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionStats {
    pub started_at: Option<String>,
    pub last_prompt_at: Option<String>,
    pub last_turn_duration_ms: Option<u64>,
    pub last_turn_ended_at: Option<String>,
    pub latest_model: Option<String>,
    pub latest_context_tokens: Option<u64>,
    pub days: Vec<DayModel>,
}

/// A real user prompt, as opposed to a tool result or a meta/injected line —
/// both of which Claude Code also records as `type: "user"`.
fn is_prompt(v: &Value) -> bool {
    if v["type"] != "user" || v["isMeta"] == true || v["isSidechain"] == true {
        return false;
    }
    match &v["message"]["content"] {
        Value::String(s) => !s.is_empty(),
        Value::Array(blocks) => !blocks.is_empty() && blocks.iter().all(|b| b["type"] != "tool_result"),
        _ => false,
    }
}

pub fn parse_session<R: BufRead>(reader: R) -> SessionStats {
    let mut stats = SessionStats::default();
    for line in reader.lines() {
        let Ok(line) = line else { continue };
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        let ts = v["timestamp"].as_str().map(str::to_string);
        if stats.started_at.is_none() {
            stats.started_at.clone_from(&ts);
        }
        if is_prompt(&v) {
            stats.last_prompt_at.clone_from(&ts);
        }
        if v["type"] == "system" && v["subtype"] == "turn_duration" {
            if let Some(ms) = v["durationMs"].as_u64() {
                stats.last_turn_duration_ms = Some(ms);
                stats.last_turn_ended_at.clone_from(&ts);
            }
        }
        let usage = &v["message"]["usage"];
        let model = v["message"]["model"].as_str().unwrap_or("");
        // "<synthetic>" marks Claude Code's own placeholder replies (zeroed
        // usage), and a sidechain is a subagent's separate context — neither
        // reflects how full the main conversation's window is.
        if usage.is_object() && model != "<synthetic>" && v["isSidechain"] != true {
            let field = |k: &str| usage[k].as_u64().unwrap_or(0);
            stats.latest_context_tokens = Some(
                field("input_tokens") + field("cache_read_input_tokens") + field("cache_creation_input_tokens"),
            );
            stats.latest_model = Some(model.to_string());
        }
    }
    stats
}

fn from_content(content: &str) -> Option<SessionStats> {
    if content.trim().is_empty() {
        return None;
    }
    let mut stats = parse_session(Cursor::new(content));
    stats.days = parse_file(Cursor::new(content));
    Some(stats)
}

fn local_transcript(session_id: &str) -> Option<String> {
    let file = format!("{session_id}.jsonl");
    fs::read_dir(local_projects_dir())
        .ok()?
        .flatten()
        .map(|e| e.path().join(&file))
        .find(|p| p.is_file())
        .and_then(|p| fs::read_to_string(p).ok())
}

fn remote_command(session_id: &str) -> String {
    format!("set -- ~/.claude/projects/*/{session_id}.jsonl; [ -f \"$1\" ] && cat \"$1\" || true")
}

#[tauri::command]
pub async fn read_local_session_stats(session_id: String) -> Result<Option<SessionStats>, String> {
    if !is_safe_id(&session_id) {
        return Err("invalid session id".into());
    }
    tauri::async_runtime::spawn_blocking(move || local_transcript(&session_id).as_deref().and_then(from_content))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn read_remote_session_stats(host: String, session_id: String) -> Result<Option<SessionStats>, String> {
    if !is_safe_id(&session_id) {
        return Err("invalid session id".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        ssh_capture(&host, &remote_command(&session_id), None).map(|out| from_content(&out))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(lines: &[&str]) -> SessionStats {
        parse_session(Cursor::new(lines.join("\n")))
    }

    const ASSISTANT: &str = r#"{"type":"assistant","timestamp":"2026-10-01T10:00:05Z","message":{"model":"claude-sonnet-5","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":1000,"cache_creation_input_tokens":200}}}"#;

    #[test]
    fn records_start_prompt_turn_and_context() {
        let s = parse(&[
            r#"{"type":"mode","mode":"normal"}"#,
            r#"{"type":"user","timestamp":"2026-10-01T10:00:00Z","message":{"content":"hello"}}"#,
            ASSISTANT,
            r#"{"type":"system","subtype":"turn_duration","durationMs":5000,"timestamp":"2026-10-01T10:00:06Z"}"#,
        ]);
        assert_eq!(s.started_at.as_deref(), Some("2026-10-01T10:00:00Z"));
        assert_eq!(s.last_prompt_at.as_deref(), Some("2026-10-01T10:00:00Z"));
        assert_eq!(s.last_turn_duration_ms, Some(5000));
        assert_eq!(s.last_turn_ended_at.as_deref(), Some("2026-10-01T10:00:06Z"));
        assert_eq!(s.latest_model.as_deref(), Some("claude-sonnet-5"));
        assert_eq!(s.latest_context_tokens, Some(1210));
    }

    #[test]
    fn tool_results_and_meta_lines_are_not_prompts() {
        let s = parse(&[
            r#"{"type":"user","timestamp":"2026-10-01T10:00:00Z","message":{"content":"first"}}"#,
            r#"{"type":"user","timestamp":"2026-10-01T10:00:01Z","message":{"content":[{"type":"tool_result"}]}}"#,
            r#"{"type":"user","isMeta":true,"timestamp":"2026-10-01T10:00:02Z","message":{"content":"caveat"}}"#,
            r#"{"type":"user","isSidechain":true,"timestamp":"2026-10-01T10:00:03Z","message":{"content":"subagent task"}}"#,
        ]);
        assert_eq!(s.last_prompt_at.as_deref(), Some("2026-10-01T10:00:00Z"));
    }

    #[test]
    fn text_block_array_counts_as_a_prompt() {
        let s = parse(&[r#"{"type":"user","timestamp":"2026-10-01T10:00:09Z","message":{"content":[{"type":"text","text":"hi"}]}}"#]);
        assert_eq!(s.last_prompt_at.as_deref(), Some("2026-10-01T10:00:09Z"));
    }

    #[test]
    fn synthetic_and_sidechain_usage_do_not_move_context() {
        let s = parse(&[
            ASSISTANT,
            r#"{"type":"assistant","message":{"model":"<synthetic>","usage":{"input_tokens":0}}}"#,
            r#"{"type":"assistant","isSidechain":true,"message":{"model":"claude-haiku-4-5","usage":{"input_tokens":99}}}"#,
        ]);
        assert_eq!(s.latest_context_tokens, Some(1210));
        assert_eq!(s.latest_model.as_deref(), Some("claude-sonnet-5"));
    }

    #[test]
    fn skips_garbage_lines() {
        let s = parse(&["not json", ASSISTANT]);
        assert_eq!(s.started_at.as_deref(), Some("2026-10-01T10:00:05Z"));
    }

    #[test]
    fn empty_content_is_no_session() {
        assert_eq!(from_content("  \n"), None);
    }

    #[test]
    fn content_includes_ledger_day_buckets() {
        let s = from_content(ASSISTANT).unwrap();
        assert_eq!(s.days.len(), 1);
        assert_eq!(s.days[0].totals.cache_read_tokens, 1000);
    }

    #[test]
    fn remote_command_embeds_the_validated_id() {
        assert_eq!(
            remote_command("abc-123"),
            "set -- ~/.claude/projects/*/abc-123.jsonl; [ -f \"$1\" ] && cat \"$1\" || true"
        );
    }
}
