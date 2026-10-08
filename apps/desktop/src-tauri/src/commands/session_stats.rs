use std::fs;
use std::io::{BufRead, Cursor, ErrorKind};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use super::id_validation::is_safe_id;
use super::usage::{for_each_json_line, local_projects_dir, mtime_nanos, ssh_capture, DayBuckets, DayModel};

/// One Claude session's transcript, summarised for the per-pane stat chip.
/// `days` uses the Usage ledger's own bucketing so a pane's tokens/cost always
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

/// `version` is an opaque size+mtime stamp: passing it back as
/// `known_version` lets an unchanged transcript skip the read and parse
/// (and, remotely, the transfer) entirely. `None` when the remote `stat`
/// lacks `-c` — every read is then a full one.
#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SessionStatsRead {
    Missing,
    Unchanged,
    Fresh { version: Option<String>, stats: SessionStats },
}

/// Slash commands and their local output are recorded as `type: "user"` too
/// (`<command-name>…`, `<local-command-stdout>…`) but aren't turns.
fn is_command_echo(text: &str) -> bool {
    let t = text.trim_start();
    t.starts_with("<command-") || t.starts_with("<local-command-")
}

/// A real user prompt, as opposed to a tool result, a slash-command echo or a
/// meta/injected line — all of which Claude Code also records as `type: "user"`.
fn is_prompt(v: &Value) -> bool {
    if v["type"] != "user" || v["isMeta"] == true || v["isSidechain"] == true {
        return false;
    }
    match &v["message"]["content"] {
        Value::String(s) => !s.is_empty() && !is_command_echo(s),
        Value::Array(blocks) => {
            !blocks.is_empty()
                && blocks
                    .iter()
                    .all(|b| b["type"] != "tool_result" && !b["text"].as_str().is_some_and(is_command_echo))
        }
        _ => false,
    }
}

fn visit_session(stats: &mut SessionStats, v: &Value) {
    let ts = v["timestamp"].as_str().map(str::to_string);
    if stats.started_at.is_none() {
        stats.started_at.clone_from(&ts);
    }
    if is_prompt(v) {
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
        stats.latest_context_tokens =
            Some(field("input_tokens") + field("cache_read_input_tokens") + field("cache_creation_input_tokens"));
        stats.latest_model = Some(model.to_string());
    }
}

/// One pass: each line is parsed once and feeds both the session fields and
/// the ledger's day buckets.
fn parse_session<R: BufRead>(reader: R) -> SessionStats {
    let mut stats = SessionStats::default();
    let mut buckets = DayBuckets::default();
    for_each_json_line(reader, |v| {
        buckets.visit(v);
        visit_session(&mut stats, v);
    });
    stats.days = buckets.finish();
    stats
}

fn fresh(version: Option<String>, content: &str) -> SessionStatsRead {
    if content.trim().is_empty() {
        return SessionStatsRead::Missing;
    }
    SessionStatsRead::Fresh { version, stats: parse_session(Cursor::new(content)) }
}

pub(crate) fn find_transcript(projects_dir: &Path, session_id: &str) -> Option<PathBuf> {
    let file = format!("{session_id}.jsonl");
    fs::read_dir(projects_dir)
        .ok()?
        .flatten()
        .map(|e| e.path().join(&file))
        .find(|p| p.is_file())
}

/// A transcript deleted between lookup and read is just "not there"; any
/// other I/O failure is surfaced so the frontend keeps its last stats.
fn missing_or_err(e: std::io::Error) -> Result<SessionStatsRead, String> {
    if e.kind() == ErrorKind::NotFound {
        Ok(SessionStatsRead::Missing)
    } else {
        Err(e.to_string())
    }
}

fn read_local(projects_dir: &Path, session_id: &str, known_version: Option<&str>) -> Result<SessionStatsRead, String> {
    let Some(path) = find_transcript(projects_dir, session_id) else {
        return Ok(SessionStatsRead::Missing);
    };
    let meta = match fs::metadata(&path) {
        Ok(m) => m,
        Err(e) => return missing_or_err(e),
    };
    let version = format!("{}:{}", meta.len(), mtime_nanos(&meta));
    if known_version == Some(version.as_str()) {
        return Ok(SessionStatsRead::Unchanged);
    }
    // Lossy rather than read_to_string: Claude Code may be mid-append, and a
    // multi-byte character torn at EOF must not fail the whole read.
    match fs::read(&path) {
        Ok(bytes) => Ok(fresh(Some(version), &String::from_utf8_lossy(&bytes))),
        Err(e) => missing_or_err(e),
    }
}

const UNCHANGED_MARKER: &str = "::ATELIER_UNCHANGED::";

/// Remote versions are `stat -c '%s %Y'` output. The value crosses the webview
/// boundary into a shell command, so anything else is ignored.
fn is_safe_version(v: &str) -> bool {
    !v.is_empty() && v.chars().all(|c| c.is_ascii_digit() || c == ' ')
}

/// A `stat` without GNU `-c` (macOS, busybox) leaves `v` empty: the file is
/// then always sent, under an empty version line.
fn remote_command(session_id: &str, known_version: Option<&str>) -> String {
    let compare = known_version
        .filter(|v| is_safe_version(v))
        .map(|known| format!("[ -n \"$v\" ] && [ \"$v\" = '{known}' ] && {{ echo '{UNCHANGED_MARKER}'; exit 0; }}; "))
        .unwrap_or_default();
    format!(
        concat!(
            "set -- ~/.claude/projects/*/{id}.jsonl; [ -f \"$1\" ] || exit 0; ",
            "v=$(stat -c '%s %Y' \"$1\" 2>/dev/null); {compare}",
            "printf '%s\\n' \"$v\"; cat \"$1\""
        ),
        id = session_id,
        compare = compare,
    )
}

fn parse_remote(out: &str) -> SessionStatsRead {
    if out.trim() == UNCHANGED_MARKER {
        return SessionStatsRead::Unchanged;
    }
    match out.split_once('\n') {
        Some((version, content)) => {
            let version = version.trim();
            fresh(is_safe_version(version).then(|| version.to_string()), content)
        }
        None => SessionStatsRead::Missing,
    }
}

fn validate(session_id: &str) -> Result<(), String> {
    if is_safe_id(session_id) {
        Ok(())
    } else {
        Err("invalid session id".into())
    }
}

#[tauri::command]
pub async fn read_local_session_stats(
    session_id: String,
    known_version: Option<String>,
) -> Result<SessionStatsRead, String> {
    validate(&session_id)?;
    tauri::async_runtime::spawn_blocking(move || read_local(&local_projects_dir(), &session_id, known_version.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_remote_session_stats(
    host: String,
    session_id: String,
    known_version: Option<String>,
) -> Result<SessionStatsRead, String> {
    validate(&session_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        ssh_capture(&host, &remote_command(&session_id, known_version.as_deref()), None).map(|out| parse_remote(&out))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::usage::{merge, multi_line_transcript, parse_file, FileStats};

    fn ledger_row(content: &str) -> Vec<DayModel> {
        let file = FileStats { size: 1, mtime: "1".into(), days: parse_file(Cursor::new(content)) };
        let submap = std::collections::HashMap::from([("/p/s1.jsonl".to_string(), file)]);
        merge(&submap).files.remove(0).days
    }

    fn parse(lines: &[&str]) -> SessionStats {
        parse_session(Cursor::new(lines.join("\n")))
    }

    fn prompt_at(content: &str) -> Option<String> {
        let line = format!(r#"{{"type":"user","timestamp":"2026-10-01T10:00:00Z","message":{{"content":{content}}}}}"#);
        parse(&[line.as_str()]).last_prompt_at
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("session_stats_test_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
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
    fn turn_duration_without_numeric_duration_does_not_overwrite() {
        let s = parse(&[
            r#"{"type":"system","subtype":"turn_duration","durationMs":5000,"timestamp":"2026-10-01T10:00:06Z"}"#,
            r#"{"type":"system","subtype":"turn_duration","durationMs":"soon","timestamp":"2026-10-01T10:09:00Z"}"#,
            r#"{"type":"system","subtype":"turn_duration","timestamp":"2026-10-01T10:10:00Z"}"#,
        ]);
        assert_eq!(s.last_turn_duration_ms, Some(5000));
        assert_eq!(s.last_turn_ended_at.as_deref(), Some("2026-10-01T10:00:06Z"));
    }

    #[test]
    fn prompt_content_shapes() {
        assert!(prompt_at(r#""hello""#).is_some());
        assert!(prompt_at(r#"[{"type":"text","text":"hi"}]"#).is_some());
        assert!(prompt_at(r#""""#).is_none());
        assert!(prompt_at("[]").is_none());
        assert!(prompt_at("42").is_none());
        assert!(prompt_at(r#"{"type":"text"}"#).is_none());
        assert!(prompt_at(r#"[{"type":"text","text":"hi"},{"type":"tool_result"}]"#).is_none());
    }

    #[test]
    fn slash_command_echoes_are_not_prompts() {
        assert!(prompt_at(r#""<command-name>/clear</command-name>""#).is_none());
        assert!(prompt_at(r#""<command-message>review</command-message>""#).is_none());
        assert!(prompt_at(r#""<local-command-stdout>ok</local-command-stdout>""#).is_none());
        assert!(prompt_at(r#"[{"type":"text","text":"<local-command-stdout>ok</local-command-stdout>"}]"#).is_none());
    }

    #[test]
    fn tool_results_meta_and_sidechain_lines_are_not_prompts() {
        let s = parse(&[
            r#"{"type":"user","timestamp":"2026-10-01T10:00:00Z","message":{"content":"first"}}"#,
            r#"{"type":"user","timestamp":"2026-10-01T10:00:01Z","message":{"content":[{"type":"tool_result"}]}}"#,
            r#"{"type":"user","isMeta":true,"timestamp":"2026-10-01T10:00:02Z","message":{"content":"caveat"}}"#,
            r#"{"type":"user","isSidechain":true,"timestamp":"2026-10-01T10:00:03Z","message":{"content":"subagent task"}}"#,
        ]);
        assert_eq!(s.last_prompt_at.as_deref(), Some("2026-10-01T10:00:00Z"));
    }

    #[test]
    fn usage_with_missing_fields_counts_what_is_there() {
        let s = parse(&[r#"{"type":"assistant","message":{"model":"m","usage":{"cache_read_input_tokens":7}}}"#]);
        assert_eq!(s.latest_context_tokens, Some(7));
    }

    #[test]
    fn later_usage_replaces_earlier() {
        let s = parse(&[
            ASSISTANT,
            r#"{"type":"assistant","message":{"model":"claude-opus-5","usage":{"input_tokens":3}}}"#,
        ]);
        assert_eq!(s.latest_context_tokens, Some(3));
        assert_eq!(s.latest_model.as_deref(), Some("claude-opus-5"));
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
    fn day_buckets_match_the_ledger_parser() {
        let content = [ASSISTANT, ASSISTANT, r#"{"type":"user","message":{"content":"x"}}"#].join("\n");
        assert_eq!(parse_session(Cursor::new(&content)).days, ledger_row(&content));
    }

    #[test]
    fn multi_line_messages_dedupe_in_days_and_keep_main_context() {
        let content = multi_line_transcript();
        let s = parse_session(Cursor::new(&content));
        assert_eq!(s.days, ledger_row(&content));
        assert_eq!(s.days.iter().map(|d| d.totals.messages).sum::<u64>(), 7);
        assert_eq!(s.latest_context_tokens, Some(402));
        assert_eq!(s.latest_model.as_deref(), Some("claude-sonnet-4-6"));
        assert_eq!(s.started_at.as_deref(), Some("2026-05-01T11:59:00Z"));
    }

    #[test]
    fn blank_content_is_missing() {
        assert_eq!(fresh(Some("1:2".into()), "  \n"), SessionStatsRead::Missing);
    }

    #[test]
    fn find_transcript_cases() {
        let dir = temp_dir("find");
        fs::create_dir_all(dir.join("proj-a")).unwrap();
        fs::create_dir_all(dir.join("proj-b").join("dir-id.jsonl")).unwrap();
        fs::write(dir.join("proj-a").join("abc.jsonl"), ASSISTANT).unwrap();
        assert_eq!(find_transcript(&dir, "abc"), Some(dir.join("proj-a").join("abc.jsonl")));
        assert_eq!(find_transcript(&dir, "nope"), None);
        assert_eq!(find_transcript(&dir, "dir-id"), None);
        assert_eq!(find_transcript(&dir.join("no-such-dir"), "abc"), None);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn read_local_is_fresh_then_unchanged_then_fresh_after_append() {
        let dir = temp_dir("local");
        fs::create_dir_all(dir.join("p")).unwrap();
        let file = dir.join("p").join("abc.jsonl");
        fs::write(&file, ASSISTANT).unwrap();

        let SessionStatsRead::Fresh { version: Some(version), stats } = read_local(&dir, "abc", None).unwrap() else {
            panic!("expected fresh")
        };
        assert_eq!(stats.latest_context_tokens, Some(1210));
        assert_eq!(read_local(&dir, "abc", Some(&version)).unwrap(), SessionStatsRead::Unchanged);

        fs::write(&file, format!("{ASSISTANT}\n{ASSISTANT}")).unwrap();
        assert!(matches!(read_local(&dir, "abc", Some(&version)).unwrap(), SessionStatsRead::Fresh { .. }));
        assert_eq!(read_local(&dir, "missing", None).unwrap(), SessionStatsRead::Missing);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn read_local_tolerates_a_torn_utf8_tail() {
        let dir = temp_dir("torn");
        fs::create_dir_all(dir.join("p")).unwrap();
        let mut bytes = format!("{ASSISTANT}\n").into_bytes();
        bytes.extend_from_slice(&"é".as_bytes()[..1]);
        fs::write(dir.join("p").join("abc.jsonl"), bytes).unwrap();
        let SessionStatsRead::Fresh { stats, .. } = read_local(&dir, "abc", None).unwrap() else {
            panic!("expected fresh")
        };
        assert_eq!(stats.latest_context_tokens, Some(1210));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn remote_command_embeds_id_and_only_a_safe_version() {
        let cmd = remote_command("abc-123", Some("10 1700000000"));
        assert!(cmd.starts_with("set -- ~/.claude/projects/*/abc-123.jsonl;"));
        assert!(cmd.contains(
            "[ -n \"$v\" ] && [ \"$v\" = '10 1700000000' ] && { echo '::ATELIER_UNCHANGED::'; exit 0; };"
        ));
        assert!(cmd.contains("stat -c '%s %Y' \"$1\" 2>/dev/null"));
        assert!(cmd.contains("printf '%s\\n' \"$v\""));
    }

    #[test]
    fn remote_command_never_compares_without_a_safe_known_version() {
        for known in [None, Some(""), Some("1'; rm -rf ~; '")] {
            let cmd = remote_command("abc", known);
            assert!(!cmd.contains(UNCHANGED_MARKER), "{known:?}");
            assert!(cmd.ends_with("printf '%s\\n' \"$v\"; cat \"$1\""));
        }
    }

    #[test]
    fn parse_remote_drops_an_empty_or_unsafe_version() {
        for line in ["", "12 abc"] {
            let SessionStatsRead::Fresh { version, stats } = parse_remote(&format!("{line}\n{ASSISTANT}\n")) else {
                panic!("expected fresh")
            };
            assert_eq!(version, None);
            assert_eq!(stats.latest_context_tokens, Some(1210));
        }
    }

    #[test]
    fn missing_or_err_only_swallows_not_found() {
        assert_eq!(missing_or_err(ErrorKind::NotFound.into()), Ok(SessionStatsRead::Missing));
        assert!(missing_or_err(ErrorKind::PermissionDenied.into()).is_err());
    }

    #[test]
    fn parse_remote_outputs() {
        assert_eq!(parse_remote(""), SessionStatsRead::Missing);
        assert_eq!(parse_remote(&format!("{UNCHANGED_MARKER}\n")), SessionStatsRead::Unchanged);
        let SessionStatsRead::Fresh { version, stats } = parse_remote(&format!("12 1700000000\n{ASSISTANT}\n")) else {
            panic!("expected fresh")
        };
        assert_eq!(version.as_deref(), Some("12 1700000000"));
        assert_eq!(stats.latest_context_tokens, Some(1210));
        assert_eq!(parse_remote("12 1700000000\n"), SessionStatsRead::Missing);
    }

    #[test]
    fn both_commands_reject_an_invalid_id_before_any_io() {
        let local = tauri::async_runtime::block_on(read_local_session_stats("../etc".into(), None));
        assert_eq!(local, Err("invalid session id".to_string()));
        let remote = tauri::async_runtime::block_on(read_remote_session_stats(
            "unreachable.invalid".into(),
            "a;b".into(),
            None,
        ));
        assert_eq!(remote, Err("invalid session id".to_string()));
    }
}
