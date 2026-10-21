use std::collections::HashMap;
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{BufRead, Cursor, ErrorKind};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use super::claude_config_dir::{local_projects_dir, remote_config_home};
use super::id_validation::is_safe_id;
use super::usage::{
    for_each_json_line, local_fetch, lock_seeded, mtime_nanos, parse_listing, read_jsonl_dir,
    remote_fetch, session_days, ssh_capture, with_fresh_files, DayBuckets, DayModel, FileDay, FileListing, FileStats,
    Transcript, UsageCache, LISTING_PRINTF, LOCAL_HOST,
};

/// One Claude session's transcript, summarised for the per-pane stat chip.
/// `days` is the session's spending including its subagents', bucketed and
/// deduped like the Usage ledger so a pane's tokens/cost agree with the
/// ledger row for the same session. Every other field is the parent
/// conversation's own.
#[derive(Serialize, Debug, PartialEq, Default, Clone)]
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

/// `version` is an opaque stamp of the parent transcript's size+mtime and of
/// its subagent files': passing it back as `known_version` turns a read that
/// found nothing new into `Unchanged`. `None` when the remote `stat` lacks
/// `-c`; every read is then a full one.
#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SessionStatsRead {
    Missing,
    Unchanged,
    Fresh { version: Option<String>, stats: SessionStats },
}

struct ParentRead {
    version: Option<String>,
    stats: SessionStats,
    days: Vec<FileDay>,
}

/// The parent transcript's last parse per (host, session id), so a read where
/// only subagents changed doesn't re-read (or re-transfer over SSH) the
/// parent. Subagent files are cached in the ledger's `UsageCache`. An entry
/// lives while its pane is open: it's dropped when the transcript goes
/// missing or the pane closes (`forget_session_stats`).
#[derive(Default)]
pub struct SessionStatsCache(Mutex<HashMap<(String, String), ParentRead>>);

impl SessionStatsCache {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<(String, String), ParentRead>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn cached_version(&self, host: &str, session_id: &str) -> Option<String> {
        self.lock().get(&(host.to_string(), session_id.to_string())).and_then(|p| p.version.clone())
    }

    fn missing(&self, host: &str, session_id: &str) -> SessionStatsRead {
        self.lock().remove(&(host.to_string(), session_id.to_string()));
        SessionStatsRead::Missing
    }

    fn forget(&self, session_id: &str) {
        self.lock().retain(|(_, id), _| id != session_id);
    }
}

struct Caches<'a> {
    files: &'a UsageCache,
    parents: &'a SessionStatsCache,
}

/// What a read found of the parent transcript, relative to its cached parse.
enum ParentSnapshot {
    Unchanged,
    Fresh { version: Option<String>, content: String },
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
fn parse_session<R: BufRead>(reader: R) -> (SessionStats, Vec<FileDay>) {
    let mut stats = SessionStats::default();
    let mut buckets = DayBuckets::default();
    for_each_json_line(reader, |v| {
        buckets.visit(v);
        visit_session(&mut stats, v);
    });
    (stats, buckets.into_file_days())
}

/// Order-independent stamp of the subagent files a read used.
fn subagents_signature(subagents: &[(&str, &FileStats)]) -> u64 {
    let mut stamps: Vec<(&str, u64, &str)> = subagents.iter().map(|(p, s)| (*p, s.size, s.mtime.as_str())).collect();
    stamps.sort_unstable();
    let mut hasher = DefaultHasher::new();
    stamps.hash(&mut hasher);
    hasher.finish()
}

fn assemble(
    session_id: &str,
    parent: &ParentRead,
    subagents: &[(&str, &FileStats)],
    known_version: Option<&str>,
) -> SessionStatsRead {
    let version = parent.version.as_ref().map(|v| format!("{v}|{:x}", subagents_signature(subagents)));
    if version.is_some() && version.as_deref() == known_version {
        return SessionStatsRead::Unchanged;
    }
    let mut files = vec![Transcript { path: session_id, parent: true, days: &parent.days }];
    files.extend(subagents.iter().map(|(p, s)| Transcript::at(p, &s.days)));
    SessionStatsRead::Fresh { version, stats: SessionStats { days: session_days(&files), ..parent.stats.clone() } }
}

/// Combine the parent transcript with the session's subagents (`listing`),
/// fetching only the subagent files that changed since they were last parsed.
fn read_session(
    host: &str,
    session_id: &str,
    known_version: Option<&str>,
    parent: ParentSnapshot,
    listing: &[FileListing],
    fetch: impl FnOnce(&[String]) -> Result<HashMap<String, Vec<FileDay>>, String>,
    caches: Caches,
) -> Result<SessionStatsRead, String> {
    let parsed = match parent {
        ParentSnapshot::Unchanged => None,
        ParentSnapshot::Fresh { content, .. } if content.trim().is_empty() => {
            return Ok(caches.parents.missing(host, session_id))
        }
        ParentSnapshot::Fresh { version, content } => {
            let (stats, days) = parse_session(Cursor::new(content));
            Some(ParentRead { version, stats, days })
        }
    };
    with_fresh_files(caches.files, host, listing, fetch, |subagents| {
        let key = (host.to_string(), session_id.to_string());
        let mut guard = caches.parents.lock();
        match parsed {
            None => guard
                .get(&key)
                .map(|p| assemble(session_id, p, subagents, known_version))
                .ok_or_else(|| "session stats cache miss".to_string()),
            Some(p) if p.version.is_none() => {
                guard.remove(&key);
                Ok(assemble(session_id, &p, subagents, known_version))
            }
            Some(p) => {
                let read = assemble(session_id, &p, subagents, known_version);
                guard.insert(key, p);
                Ok(read)
            }
        }
    })?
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
fn missing_or_err(e: std::io::Error, parents: &SessionStatsCache, session_id: &str) -> Result<SessionStatsRead, String> {
    if e.kind() == ErrorKind::NotFound {
        Ok(parents.missing(LOCAL_HOST, session_id))
    } else {
        Err(e.to_string())
    }
}

fn read_local(
    projects_dir: &Path,
    session_id: &str,
    known_version: Option<&str>,
    caches: Caches,
) -> Result<SessionStatsRead, String> {
    let Some(path) = find_transcript(projects_dir, session_id) else {
        return Ok(caches.parents.missing(LOCAL_HOST, session_id));
    };
    let meta = match fs::metadata(&path) {
        Ok(m) => m,
        Err(e) => return missing_or_err(e, caches.parents, session_id),
    };
    let version = format!("{}:{}", meta.len(), mtime_nanos(&meta));
    let parent = if caches.parents.cached_version(LOCAL_HOST, session_id).as_deref() == Some(version.as_str()) {
        ParentSnapshot::Unchanged
    } else {
        // Lossy rather than read_to_string: Claude Code may be mid-append, and
        // a multi-byte character torn at EOF must not fail the whole read.
        match fs::read(&path) {
            Ok(bytes) => {
                ParentSnapshot::Fresh { version: Some(version), content: String::from_utf8_lossy(&bytes).into_owned() }
            }
            Err(e) => return missing_or_err(e, caches.parents, session_id),
        }
    };
    let (listing, _) = read_jsonl_dir(&path.with_extension("").join("subagents"));
    read_session(LOCAL_HOST, session_id, known_version, parent, &listing, |paths| Ok(local_fetch(paths)), caches)
}

const UNCHANGED_MARKER: &str = "::ATELIER_UNCHANGED::";
const PARENT_MARKER: &str = "::ATELIER_PARENT::";

/// Remote versions are `stat -c '%s %Y'` output. The value is embedded in a
/// shell command, so anything else is ignored.
fn is_safe_version(v: &str) -> bool {
    !v.is_empty() && v.chars().all(|c| c.is_ascii_digit() || c == ' ')
}

/// One round trip: the subagents' `find` listing (the same files the local
/// read lists), then the parent's version and content, or `UNCHANGED_MARKER`
/// when its version matches the cached parse. A `stat` without GNU `-c`
/// (macOS, busybox) leaves `v` empty: the parent is then always sent, under
/// an empty version line. Changed subagent files are fetched in a second
/// round trip, only when there are any.
fn remote_command(config_home: &str, session_id: &str, cached_version: Option<&str>) -> String {
    let compare = cached_version
        .filter(|v| is_safe_version(v))
        .map(|known| format!("[ -n \"$v\" ] && [ \"$v\" = '{known}' ] && {{ echo '{UNCHANGED_MARKER}'; exit 0; }}; "))
        .unwrap_or_default();
    format!(
        concat!(
            "set -- {home}/projects/*/{id}.jsonl; [ -f \"$1\" ] || exit 0; ",
            "find \"${{1%.jsonl}}/subagents\" -maxdepth 1 -type f -name '*.jsonl' {listing} 2>/dev/null; ",
            "echo '{parent}'; ",
            "v=$(stat -c '%s %Y' \"$1\" 2>/dev/null); {compare}",
            "printf '%s\\n' \"$v\"; cat \"$1\""
        ),
        home = config_home,
        id = session_id,
        listing = LISTING_PRINTF,
        parent = PARENT_MARKER,
        compare = compare,
    )
}

/// A listed file directly in this session's `subagents/` folder; anything
/// else (an odd file name splitting a row) is dropped.
fn is_session_subagent(path: &str, session_id: &str) -> bool {
    path.rsplit_once('/')
        .is_some_and(|(dir, name)| !name.is_empty() && dir.ends_with(&format!("/{session_id}/subagents")))
}

/// `None` when the parent transcript doesn't exist.
fn parse_remote(out: &str, session_id: &str) -> Option<(ParentSnapshot, Vec<FileListing>)> {
    let (listing, parent) = out.split_once(PARENT_MARKER)?;
    let parent = parent.strip_prefix('\n').unwrap_or(parent);
    let snapshot = if parent.trim() == UNCHANGED_MARKER {
        ParentSnapshot::Unchanged
    } else {
        let (version, content) = parent.split_once('\n')?;
        let version = version.trim();
        ParentSnapshot::Fresh {
            version: is_safe_version(version).then(|| version.to_string()),
            content: content.to_string(),
        }
    };
    let listing = parse_listing(listing).into_iter().filter(|l| is_session_subagent(&l.path, session_id)).collect();
    Some((snapshot, listing))
}

fn read_remote(host: &str, config_dir: Option<&str>, session_id: &str, known_version: Option<&str>, caches: Caches) -> Result<SessionStatsRead, String> {
    let cached = caches.parents.cached_version(host, session_id);
    let out = ssh_capture(host, &remote_command(&remote_config_home(config_dir), session_id, cached.as_deref()), None)?;
    read_remote_output(host, session_id, known_version, &out, caches)
}

fn read_remote_output(
    host: &str,
    session_id: &str,
    known_version: Option<&str>,
    out: &str,
    caches: Caches,
) -> Result<SessionStatsRead, String> {
    let Some((parent, listing)) = parse_remote(out, session_id) else {
        return Ok(caches.parents.missing(host, session_id));
    };
    read_session(host, session_id, known_version, parent, &listing, |paths| remote_fetch(host, paths), caches)
}

fn validate(session_id: &str) -> Result<(), String> {
    if is_safe_id(session_id) {
        Ok(())
    } else {
        Err("invalid session id".into())
    }
}

/// Run `read` off the IPC thread with the stats caches, the ledger's seeded
/// from disk first so the chip reuses the subagent files it already parsed.
async fn with_caches(
    app: AppHandle,
    read: impl FnOnce(Caches) -> Result<SessionStatsRead, String> + Send + 'static,
) -> Result<SessionStatsRead, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let files = app.state::<UsageCache>();
        drop(lock_seeded(&app, &files));
        read(Caches { files: &files, parents: &app.state::<SessionStatsCache>() })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_local_session_stats(
    app: AppHandle,
    session_id: String,
    known_version: Option<String>,
    config_dir: Option<String>,
) -> Result<SessionStatsRead, String> {
    validate(&session_id)?;
    let projects = local_projects_dir(config_dir.as_deref());
    with_caches(app, move |caches| read_local(&projects, &session_id, known_version.as_deref(), caches)).await
}

#[tauri::command]
pub async fn read_remote_session_stats(
    app: AppHandle,
    host: String,
    session_id: String,
    known_version: Option<String>,
    config_dir: Option<String>,
) -> Result<SessionStatsRead, String> {
    validate(&session_id)?;
    with_caches(app, move |caches| read_remote(&host, config_dir.as_deref(), &session_id, known_version.as_deref(), caches)).await
}

/// Drop a closed pane's cached parent parse, on every host.
#[tauri::command]
pub fn forget_session_stats(session_id: String, parents: tauri::State<'_, SessionStatsCache>) -> Result<(), String> {
    validate(&session_id)?;
    parents.forget(&session_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::usage::{merge, multi_line_transcript, parse_file};
    use std::cell::RefCell;

    fn ledger_row(content: &str) -> Vec<DayModel> {
        let file = FileStats { size: 1, mtime: "1".into(), days: parse_file(Cursor::new(content)) };
        let submap = HashMap::from([("/p/s1.jsonl".to_string(), file)]);
        merge(&submap).files.remove(0).days
    }

    fn chip_days(content: &str) -> Vec<DayModel> {
        let (_, days) = parse_session(Cursor::new(content));
        session_days(&[Transcript { path: "s1", parent: true, days: &days }])
    }

    fn parse(lines: &[&str]) -> SessionStats {
        parse_session(Cursor::new(lines.join("\n"))).0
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

    fn caches<'a>(files: &'a UsageCache, parents: &'a SessionStatsCache) -> Caches<'a> {
        Caches { files, parents }
    }

    fn fresh_stats(read: SessionStatsRead) -> (Option<String>, SessionStats) {
        match read {
            SessionStatsRead::Fresh { version, stats } => (version, stats),
            other => panic!("expected fresh, got {other:?}"),
        }
    }

    const ASSISTANT: &str = r#"{"type":"assistant","timestamp":"2026-10-01T10:00:05Z","message":{"model":"claude-sonnet-5","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":1000,"cache_creation_input_tokens":200}}}"#;

    fn keyed(id: &str, input: u64, output: u64) -> String {
        format!(
            r#"{{"type":"assistant","timestamp":"2026-10-01T10:00:05Z","sessionId":"s1","message":{{"id":"{id}","model":"claude-sonnet-5","usage":{{"input_tokens":{input},"output_tokens":{output}}}}}}}"#
        )
    }

    fn total_input(days: &[DayModel]) -> u64 {
        days.iter().map(|d| d.totals.input_tokens).sum()
    }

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
        assert_eq!(chip_days(&content), ledger_row(&content));
    }

    #[test]
    fn multi_line_messages_dedupe_in_days_and_keep_main_context() {
        let content = multi_line_transcript();
        let days = chip_days(&content);
        assert_eq!(days, ledger_row(&content));
        assert_eq!(days.iter().map(|d| d.totals.messages).sum::<u64>(), 7);
        let s = parse_session(Cursor::new(&content)).0;
        assert_eq!(s.latest_context_tokens, Some(402));
        assert_eq!(s.latest_model.as_deref(), Some("claude-sonnet-4-6"));
        assert_eq!(s.started_at.as_deref(), Some("2026-05-01T11:59:00Z"));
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
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());

        let (version, stats) = fresh_stats(read_local(&dir, "abc", None, caches(&files, &parents)).unwrap());
        let version = version.unwrap();
        assert_eq!(stats.latest_context_tokens, Some(1210));
        assert_eq!(
            read_local(&dir, "abc", Some(&version), caches(&files, &parents)).unwrap(),
            SessionStatsRead::Unchanged
        );

        fs::write(&file, format!("{ASSISTANT}\n{ASSISTANT}")).unwrap();
        assert!(matches!(
            read_local(&dir, "abc", Some(&version), caches(&files, &parents)).unwrap(),
            SessionStatsRead::Fresh { .. }
        ));
        assert_eq!(read_local(&dir, "missing", None, caches(&files, &parents)).unwrap(), SessionStatsRead::Missing);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn read_local_blank_transcript_is_missing() {
        let dir = temp_dir("blank");
        fs::create_dir_all(dir.join("p")).unwrap();
        fs::write(dir.join("p").join("abc.jsonl"), "  \n").unwrap();
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        assert_eq!(read_local(&dir, "abc", None, caches(&files, &parents)).unwrap(), SessionStatsRead::Missing);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn read_local_tolerates_a_torn_utf8_tail() {
        let dir = temp_dir("torn");
        fs::create_dir_all(dir.join("p")).unwrap();
        let mut bytes = format!("{ASSISTANT}\n").into_bytes();
        bytes.extend_from_slice(&"é".as_bytes()[..1]);
        fs::write(dir.join("p").join("abc.jsonl"), bytes).unwrap();
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        let (_, stats) = fresh_stats(read_local(&dir, "abc", None, caches(&files, &parents)).unwrap());
        assert_eq!(stats.latest_context_tokens, Some(1210));
        let _ = fs::remove_dir_all(dir);
    }

    /// The chip counts the subagents' own messages too, while context stays
    /// the parent's, and its days equal the ledger's row for the session.
    #[test]
    fn read_local_includes_subagents_and_matches_the_ledger_row() {
        let dir = temp_dir("subagents");
        let sub_dir = dir.join("p").join("s1").join("subagents");
        fs::create_dir_all(&sub_dir).unwrap();
        let parent_path = dir.join("p").join("s1.jsonl");
        let parent = [ASSISTANT.to_string(), keyed("msg_A", 10, 5), keyed("msg_B", 20, 5)].join("\n");
        let agent_a = [keyed("msg_B", 20, 99), keyed("msg_C", 30, 5)].join("\n");
        let agent_b = [keyed("msg_C", 30, 7), keyed("msg_D", 40, 5)].join("\n");
        fs::write(&parent_path, &parent).unwrap();
        fs::write(sub_dir.join("agent-a.jsonl"), &agent_a).unwrap();
        fs::write(sub_dir.join("agent-b.jsonl"), &agent_b).unwrap();
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());

        let (_, stats) = fresh_stats(read_local(&dir, "s1", None, caches(&files, &parents)).unwrap());
        assert_eq!(stats.latest_context_tokens, Some(20));
        assert_eq!(total_input(&stats.days), 10 + 10 + 20 + 30 + 40);
        assert_eq!(stats.days.iter().map(|d| d.totals.output_tokens).sum::<u64>(), 5 + 5 + 5 + 7 + 5);

        let submap: HashMap<String, FileStats> = [
            (parent_path, parent),
            (sub_dir.join("agent-a.jsonl"), agent_a),
            (sub_dir.join("agent-b.jsonl"), agent_b),
        ]
        .into_iter()
        .map(|(p, c)| {
            (p.to_string_lossy().into_owned(), FileStats { size: 1, mtime: "1".into(), days: parse_file(Cursor::new(c)) })
        })
        .collect();
        let ledger = merge(&submap);
        let row = ledger.files.iter().find(|f| f.session_id.as_deref() == Some("s1")).unwrap();
        assert_eq!(stats.days, row.days);
        let _ = fs::remove_dir_all(dir);
    }

    /// A changed subagent is the only file re-read: agent-a's cached entry is
    /// doctored (same size/mtime), and the next read still reports it.
    #[test]
    fn read_local_rereads_only_changed_subagent_files() {
        let dir = temp_dir("incremental");
        let sub_dir = dir.join("p").join("s1").join("subagents");
        fs::create_dir_all(&sub_dir).unwrap();
        fs::write(dir.join("p").join("s1.jsonl"), keyed("msg_A", 1, 1)).unwrap();
        let (a, b) = (sub_dir.join("agent-a.jsonl"), sub_dir.join("agent-b.jsonl"));
        fs::write(&a, keyed("msg_B", 10, 1)).unwrap();
        fs::write(&b, keyed("msg_C", 100, 1)).unwrap();
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());

        let (version, stats) = fresh_stats(read_local(&dir, "s1", None, caches(&files, &parents)).unwrap());
        assert_eq!(total_input(&stats.days), 111);
        assert_eq!(
            read_local(&dir, "s1", version.as_deref(), caches(&files, &parents)).unwrap(),
            SessionStatsRead::Unchanged
        );

        let a_key = a.to_string_lossy().into_owned();
        files.files.lock().unwrap().get_mut(LOCAL_HOST).unwrap().get_mut(&a_key).unwrap().days =
            parse_file(Cursor::new(keyed("msg_B", 5000, 1)));
        fs::write(&b, [keyed("msg_C", 100, 1), keyed("msg_E", 200, 1)].join("\n")).unwrap();

        let (next, stats) = fresh_stats(read_local(&dir, "s1", version.as_deref(), caches(&files, &parents)).unwrap());
        assert_ne!(next, version);
        assert_eq!(total_input(&stats.days), 1 + 5000 + 100 + 200);
        let _ = fs::remove_dir_all(dir);
    }

    fn listing(entries: &[(&str, u64)]) -> Vec<FileListing> {
        entries.iter().map(|(p, size)| FileListing { path: p.to_string(), size: *size, mtime: "1".into() }).collect()
    }

    /// The remote path's flow: only stale subagents reach `fetch` (the second
    /// SSH round trip), none at all when nothing changed, and an unchanged
    /// parent is served from its cached parse.
    #[test]
    fn read_session_fetches_only_stale_subagents_and_reuses_the_cached_parent() {
        const A: &str = "/h/.claude/projects/p/s1/subagents/agent-a.jsonl";
        const B: &str = "/h/.claude/projects/p/s1/subagents/agent-b.jsonl";
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        let fetched: RefCell<Vec<Vec<String>>> = RefCell::new(Vec::new());
        let fetch = |contents: Vec<(&'static str, String)>| {
            let fetched = &fetched;
            move |paths: &[String]| {
                fetched.borrow_mut().push(paths.to_vec());
                Ok(contents.into_iter().map(|(p, c)| (p.to_string(), parse_file(Cursor::new(c)))).collect())
            }
        };
        let parent = || ParentSnapshot::Fresh { version: Some("1 1".into()), content: keyed("msg_A", 1, 1) };
        let read = |snapshot, entries: &[(&str, u64)], contents, known: Option<&str>| {
            read_session("vps", "s1", known, snapshot, &listing(entries), fetch(contents), caches(&files, &parents))
                .unwrap()
        };

        let (v1, stats) = fresh_stats(read(
            parent(),
            &[(A, 1), (B, 1)],
            vec![(A, keyed("msg_B", 10, 1)), (B, keyed("msg_C", 100, 1))],
            None,
        ));
        assert_eq!(total_input(&stats.days), 111);
        assert_eq!(fetched.borrow().last().map(|p| p.len()), Some(2));

        let unchanged = read(ParentSnapshot::Unchanged, &[(A, 1), (B, 1)], vec![], v1.as_deref());
        assert_eq!(unchanged, SessionStatsRead::Unchanged);
        assert_eq!(fetched.borrow().len(), 1, "nothing stale, no fetch");

        let (v2, stats) = fresh_stats(read(
            ParentSnapshot::Unchanged,
            &[(A, 1), (B, 2)],
            vec![(B, [keyed("msg_C", 100, 1), keyed("msg_E", 200, 1)].join("\n"))],
            v1.as_deref(),
        ));
        assert_eq!(fetched.borrow().last(), Some(&vec![B.to_string()]));
        assert_eq!(total_input(&stats.days), 311);
        assert_ne!(v2, v1);
    }

    #[test]
    fn read_session_without_a_version_never_caches_the_parent() {
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        let snapshot = ParentSnapshot::Fresh { version: None, content: ASSISTANT.into() };
        let (version, _) =
            fresh_stats(read_session("vps", "s1", None, snapshot, &[], |_| unreachable!(), caches(&files, &parents)).unwrap());
        assert_eq!(version, None);
        assert_eq!(parents.cached_version("vps", "s1"), None);
        let unchanged = read_session("vps", "s1", None, ParentSnapshot::Unchanged, &[], |_| unreachable!(), caches(&files, &parents));
        assert!(unchanged.is_err());
    }

    #[test]
    fn remote_command_lists_subagents_then_the_parent_and_embeds_only_a_safe_version() {
        let cmd = remote_command("~/.claude", "abc-123", Some("10 1700000000"));
        assert!(cmd.starts_with("set -- ~/.claude/projects/*/abc-123.jsonl; [ -f \"$1\" ] || exit 0; "));
        assert!(cmd.contains(&format!(
            "find \"${{1%.jsonl}}/subagents\" -maxdepth 1 -type f -name '*.jsonl' {LISTING_PRINTF} 2>/dev/null; echo '::ATELIER_PARENT::';"
        )));
        assert!(cmd.contains(
            "[ -n \"$v\" ] && [ \"$v\" = '10 1700000000' ] && { echo '::ATELIER_UNCHANGED::'; exit 0; };"
        ));
        assert!(cmd.contains("stat -c '%s %Y' \"$1\" 2>/dev/null"));
        assert!(cmd.ends_with("printf '%s\\n' \"$v\"; cat \"$1\""));
    }

    #[test]
    fn remote_command_globs_a_quoted_profile_config_home() {
        let cmd = remote_command(&remote_config_home(Some("/home/u/work")), "abc", None);
        assert!(cmd.starts_with("set -- '/home/u/work'/projects/*/abc.jsonl; [ -f \"$1\" ] || exit 0; "));
    }

    #[test]
    fn remote_command_never_compares_without_a_safe_cached_version() {
        for known in [None, Some(""), Some("1'; rm -rf ~; '")] {
            let cmd = remote_command("~/.claude", "abc", known);
            assert!(!cmd.contains(UNCHANGED_MARKER), "{known:?}");
            assert!(cmd.ends_with("printf '%s\\n' \"$v\"; cat \"$1\""));
        }
    }

    #[test]
    fn parse_remote_outputs() {
        assert!(parse_remote("", "s1").is_none());
        assert!(parse_remote(&format!("{PARENT_MARKER}\n"), "s1").is_none());

        let (snapshot, listing) =
            parse_remote(&format!("/p/s1/subagents/agent-a.jsonl\t12\t1700000000.5\n{PARENT_MARKER}\n{UNCHANGED_MARKER}\n"), "s1")
                .unwrap();
        assert!(matches!(snapshot, ParentSnapshot::Unchanged));
        assert_eq!(
            listing,
            vec![FileListing { path: "/p/s1/subagents/agent-a.jsonl".into(), size: 12, mtime: "1700000000.5".into() }]
        );

        let (snapshot, listing) = parse_remote(&format!("{PARENT_MARKER}\n12 1700000000\n{ASSISTANT}\n"), "s1").unwrap();
        assert!(listing.is_empty());
        let ParentSnapshot::Fresh { version, content } = snapshot else { panic!("expected fresh") };
        assert_eq!(version.as_deref(), Some("12 1700000000"));
        assert_eq!(content.trim(), ASSISTANT);
    }

    #[test]
    fn parse_remote_drops_an_empty_or_unsafe_version() {
        for line in ["", "12 abc"] {
            let Some((ParentSnapshot::Fresh { version, .. }, _)) =
                parse_remote(&format!("{PARENT_MARKER}\n{line}\n{ASSISTANT}\n"), "s1")
            else {
                panic!("expected fresh")
            };
            assert_eq!(version, None);
        }
    }

    #[test]
    fn missing_or_err_only_swallows_not_found() {
        let parents = SessionStatsCache::default();
        cache_parent(&parents, LOCAL_HOST, "s1");
        assert!(missing_or_err(ErrorKind::PermissionDenied.into(), &parents, "s1").is_err());
        assert!(parents.cached_version(LOCAL_HOST, "s1").is_some());
        assert_eq!(missing_or_err(ErrorKind::NotFound.into(), &parents, "s1"), Ok(SessionStatsRead::Missing));
        assert_eq!(parents.cached_version(LOCAL_HOST, "s1"), None);
    }

    #[test]
    fn a_remote_read_without_a_parent_drops_the_cached_parent() {
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        cache_parent(&parents, "vps", "s1");
        assert_eq!(read_remote_output("vps", "s1", None, "", caches(&files, &parents)).unwrap(), SessionStatsRead::Missing);
        assert_eq!(parents.cached_version("vps", "s1"), None);
    }

    #[test]
    fn an_empty_parent_transcript_drops_the_cached_parent() {
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        cache_parent(&parents, "vps", "s1");
        let empty = ParentSnapshot::Fresh { version: Some("0 1".into()), content: " \n".into() };
        let read = read_session("vps", "s1", None, empty, &[], |_| unreachable!(), caches(&files, &parents));
        assert_eq!(read.unwrap(), SessionStatsRead::Missing);
        assert_eq!(parents.cached_version("vps", "s1"), None);
    }

    fn cache_parent(parents: &SessionStatsCache, host: &str, session_id: &str) {
        let read = ParentRead { version: Some("1".into()), stats: SessionStats::default(), days: Vec::new() };
        parents.lock().insert((host.to_string(), session_id.to_string()), read);
    }

    #[test]
    fn a_missing_transcript_or_a_closed_pane_drops_the_cached_parent() {
        let dir = temp_dir("evict");
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        cache_parent(&parents, LOCAL_HOST, "gone");
        assert_eq!(read_local(&dir, "gone", None, caches(&files, &parents)).unwrap(), SessionStatsRead::Missing);
        assert_eq!(parents.cached_version(LOCAL_HOST, "gone"), None);

        cache_parent(&parents, LOCAL_HOST, "s1");
        cache_parent(&parents, "vps", "s1");
        cache_parent(&parents, "vps", "s2");
        parents.forget("s1");
        assert_eq!(parents.lock().len(), 1);
        assert!(parents.cached_version("vps", "s2").is_some());
        let _ = fs::remove_dir_all(dir);
    }

    /// A parent-only change re-parses the parent, takes every subagent from
    /// the cache, and yields a new version.
    #[test]
    fn a_parent_only_change_reuses_every_cached_subagent() {
        const A: &str = "/h/.claude/projects/p/s1/subagents/agent-a.jsonl";
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        let entries = listing(&[(A, 1)]);
        let first = ParentSnapshot::Fresh { version: Some("1 1".into()), content: keyed("msg_A", 1, 1) };
        let fetch_a = |_: &[String]| Ok(HashMap::from([(A.to_string(), parse_file(Cursor::new(keyed("msg_B", 10, 1))))]));
        let (v1, _) = fresh_stats(read_session("vps", "s1", None, first, &entries, fetch_a, caches(&files, &parents)).unwrap());

        let grown = [keyed("msg_A", 1, 1), keyed("msg_C", 100, 1)].join("\n");
        let second = ParentSnapshot::Fresh { version: Some("2 2".into()), content: grown };
        let (v2, stats) = fresh_stats(
            read_session("vps", "s1", v1.as_deref(), second, &entries, |_| unreachable!(), caches(&files, &parents))
                .unwrap(),
        );
        assert_eq!(total_input(&stats.days), 111);
        assert_ne!(v2, v1);
        assert_eq!(parents.cached_version("vps", "s1").as_deref(), Some("2 2"));
    }

    #[test]
    fn subagents_signature_ignores_order_but_not_an_mtime_change() {
        let stats = |mtime: &str| FileStats { size: 5, mtime: mtime.into(), days: Vec::new() };
        let (a, b, b_touched) = (stats("1"), stats("2"), stats("3"));
        let sig = subagents_signature(&[("/a", &a), ("/b", &b)]);
        assert_eq!(sig, subagents_signature(&[("/b", &b), ("/a", &a)]));
        assert_ne!(sig, subagents_signature(&[("/a", &a), ("/b", &b_touched)]));
    }

    #[test]
    fn parse_remote_keeps_only_files_directly_in_the_session_subagents_folder() {
        let out = format!(
            "/h/p/s1/subagents/agent-a.jsonl\t1\t1\n/h/p/s2/subagents/agent-b.jsonl\t1\t1\n/h/p/s1/subagents/x/agent-c.jsonl\t1\t1\nstray\t1\t1\n{PARENT_MARKER}\n{UNCHANGED_MARKER}\n"
        );
        let (_, listing) = parse_remote(&out, "s1").unwrap();
        assert_eq!(listing.iter().map(|l| l.path.as_str()).collect::<Vec<_>>(), ["/h/p/s1/subagents/agent-a.jsonl"]);
    }

    #[test]
    fn validate_rejects_ids_that_could_escape_the_glob() {
        assert_eq!(validate("../etc"), Err("invalid session id".to_string()));
        assert_eq!(validate("a;b"), Err("invalid session id".to_string()));
        assert_eq!(validate("abc-123"), Ok(()));
    }
}
