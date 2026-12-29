use std::collections::HashMap;
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{Cursor, ErrorKind, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use super::claude_config_dir::{local_projects_dir, remote_config_home};
use super::id_validation::is_safe_id;
use super::jsonl::complete_lines_len;
use super::usage::{
    for_each_json_line, local_fetch, lock_seeded, mtime_nanos, parse_listing, read_jsonl_dir,
    remote_fetch, session_days, ssh_capture_bytes, with_fresh_files, DayBuckets, DayModel, FileDay, FileListing, FileStats,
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

/// `version` is an opaque stamp of the parent transcript's size+mtime+inode and of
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

/// How many bytes before the offset are kept to recognise the transcript a
/// parse stopped in. Long enough to span the uuid and timestamp of a line.
const TAIL_BYTES: usize = 4096;

/// The parse of a parent transcript up to its last complete line, so the next
/// read continues from `offset` instead of from the start.
#[derive(Default)]
struct ParentRead {
    version: Option<String>,
    stats: SessionStats,
    buckets: DayBuckets,
    offset: u64,
    /// The last bytes before `offset`. A transcript rewritten since the parse
    /// doesn't have them there any more, whatever its new size.
    tail: Vec<u8>,
    /// A last line that is complete JSON but has no newline yet: shown, but
    /// read again next time, so it isn't in `stats` and `buckets`.
    pending: Option<Value>,
}

impl ParentRead {
    /// `None` for a blank transcript.
    fn parse(version: Option<String>, content: &[u8]) -> Option<Self> {
        if content.trim_ascii().is_empty() {
            return None;
        }
        let mut parent = ParentRead::default();
        parent.append(version, content);
        Some(parent)
    }

    /// Continue the parse with everything that follows `offset`.
    fn append(&mut self, version: Option<String>, bytes: &[u8]) {
        let end = complete_lines_len(bytes);
        let (complete, unfinished) = bytes.split_at(end);
        for_each_lossy_json_line(complete, |v| {
            self.buckets.visit(v);
            visit_session(&mut self.stats, v);
        });
        self.pending = None;
        for_each_lossy_json_line(unfinished, |v| self.pending = Some(v.clone()));
        self.offset += end as u64;
        self.tail.extend_from_slice(&complete[end.saturating_sub(TAIL_BYTES)..]);
        self.tail.drain(..self.tail.len().saturating_sub(TAIL_BYTES));
        self.version = version;
    }

    /// Whether the file `version` stamps can be the one parsed, grown since.
    fn can_resume(&self, version: &str) -> bool {
        self.offset > 0 && self.version.as_deref().map(version_inode) == Some(version_inode(version))
    }

    fn resume_from(&self) -> u64 {
        self.offset - self.tail.len() as u64
    }

    /// Continue with the bytes read from `resume_from`. `false`, and nothing
    /// changed, when they don't start with `tail`: the transcript was replaced.
    fn resume(&mut self, version: Option<String>, bytes: &[u8]) -> bool {
        let Some(appended) = bytes.strip_prefix(self.tail.as_slice()) else { return false };
        self.append(version, appended);
        true
    }

    fn summary(&self) -> (SessionStats, Vec<FileDay>) {
        let (mut stats, mut buckets) = (self.stats.clone(), self.buckets.clone());
        if let Some(v) = &self.pending {
            buckets.visit(v);
            visit_session(&mut stats, v);
        }
        (stats, buckets.into_file_days())
    }
}

/// Versions are `<size> <mtime> <inode>`.
fn version_inode(version: &str) -> &str {
    version.rsplit(' ').next().unwrap_or_default()
}

/// Lossy because Claude Code may be mid-append, and a multi-byte character
/// torn at EOF must not fail the whole read.
fn for_each_lossy_json_line(bytes: &[u8], f: impl FnMut(&Value)) {
    for_each_json_line(Cursor::new(String::from_utf8_lossy(bytes).as_bytes()), f);
}

/// The parent transcript's parse so far per (host, session id), so a read
/// only parses (and transfers over SSH) the lines added since the last one.
/// Subagent files are cached in the ledger's `UsageCache`. An entry lives
/// while its pane is open: it's dropped when the transcript goes missing or
/// the pane closes (`forget_session_stats`).
#[derive(Default)]
pub struct SessionStatsCache(Mutex<HashMap<(String, String), ParentRead>>);

impl SessionStatsCache {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<(String, String), ParentRead>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Run `read` on the cached parse, then keep what it leaves there. The
    /// parse is taken out of the cache meanwhile: a concurrent read of the same
    /// session starts from scratch rather than adding the same lines twice.
    fn with_parent<T>(&self, host: &str, session_id: &str, read: impl FnOnce(&mut Option<ParentRead>) -> T) -> T {
        let key = (host.to_string(), session_id.to_string());
        let mut parent = self.lock().remove(&key);
        let result = read(&mut parent);
        if let Some(parent) = parent.filter(|p| p.version.is_some()) {
            self.lock().insert(key, parent);
        }
        result
    }

    fn forget(&self, session_id: &str) {
        self.lock().retain(|(_, id), _| id != session_id);
    }
}

struct Caches<'a> {
    files: &'a UsageCache,
    parents: &'a SessionStatsCache,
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
    let (stats, days) = parent.summary();
    let mut files = vec![Transcript { path: session_id, parent: true, days: &days }];
    files.extend(subagents.iter().map(|(p, s)| Transcript::at(p, &s.days)));
    SessionStatsRead::Fresh { version, stats: SessionStats { days: session_days(&files), ..stats } }
}

/// Combine the parent transcript with the session's subagents (`listing`),
/// fetching only the subagent files that changed since they were last parsed.
fn read_session(
    host: &str,
    session_id: &str,
    known_version: Option<&str>,
    parent: Option<&ParentRead>,
    listing: &[FileListing],
    fetch: impl FnOnce(&[String]) -> Result<HashMap<String, Vec<FileDay>>, String>,
    files: &UsageCache,
) -> Result<SessionStatsRead, String> {
    let Some(parent) = parent else { return Ok(SessionStatsRead::Missing) };
    with_fresh_files(files, host, listing, fetch, |subagents| assemble(session_id, parent, subagents, known_version))
}

pub(crate) fn find_transcript(projects_dir: &Path, session_id: &str) -> Option<PathBuf> {
    let file = format!("{session_id}.jsonl");
    fs::read_dir(projects_dir)
        .ok()?
        .flatten()
        .map(|e| e.path().join(&file))
        .find(|p| p.is_file())
}

fn local_version(meta: &fs::Metadata) -> String {
    #[cfg(unix)]
    let inode = std::os::unix::fs::MetadataExt::ino(meta);
    #[cfg(not(unix))]
    let inode = 0;
    format!("{} {} {inode}", meta.len(), mtime_nanos(meta))
}

fn refresh_local(path: &Path, parent: &mut Option<ParentRead>) -> std::io::Result<()> {
    let mut file = fs::File::open(path)?;
    let version = local_version(&file.metadata()?);
    let mut bytes = Vec::new();
    if let Some(p) = parent {
        if p.version.as_ref() == Some(&version) {
            return Ok(());
        }
        if p.can_resume(&version) {
            file.seek(SeekFrom::Start(p.resume_from()))?;
            file.read_to_end(&mut bytes)?;
            if p.resume(Some(version.clone()), &bytes) {
                return Ok(());
            }
            bytes.clear();
            file.rewind()?;
        }
    }
    file.read_to_end(&mut bytes)?;
    *parent = ParentRead::parse(Some(version), &bytes);
    Ok(())
}

fn read_local(
    projects_dir: &Path,
    session_id: &str,
    known_version: Option<&str>,
    caches: Caches,
) -> Result<SessionStatsRead, String> {
    caches.parents.with_parent(LOCAL_HOST, session_id, |parent| {
        let Some(path) = find_transcript(projects_dir, session_id) else {
            *parent = None;
            return Ok(SessionStatsRead::Missing);
        };
        match refresh_local(&path, parent) {
            // Deleted between lookup and read: just "not there". Any other I/O
            // failure is surfaced so the frontend keeps its last stats.
            Err(e) if e.kind() == ErrorKind::NotFound => *parent = None,
            result => result.map_err(|e| e.to_string())?,
        }
        let (listing, _) = read_jsonl_dir(&path.with_extension("").join("subagents"));
        read_session(LOCAL_HOST, session_id, known_version, parent.as_ref(), &listing, |paths| Ok(local_fetch(paths)), caches.files)
    })
}

const UNCHANGED_MARKER: &str = "::ATELIER_UNCHANGED::";
const PARENT_MARKER: &str = "::ATELIER_PARENT::";
const RESUMED_MARKER: &str = "::ATELIER_RESUMED::";

/// Remote versions are `stat -c '%s %Y %i'` output. The value is embedded in a
/// shell command, so anything else is ignored.
fn is_safe_version(v: &str) -> bool {
    !v.is_empty() && v.chars().all(|c| c.is_ascii_digit() || c == ' ')
}

/// One round trip: the subagents' `find` listing (the same files the local
/// read lists), then one of
/// - `UNCHANGED_MARKER`, when the parent's version matches the cached parse;
/// - `RESUMED_MARKER`, the version, and the bytes from `resume_from` on, when
///   it can be the cached file grown since: same inode, not shorter;
/// - the version and the whole content.
///
/// What was sent is always settled before the first content byte, so content
/// can't pass for a marker. A `stat` without GNU `-c` (macOS) leaves `v`
/// empty: the parent is then always sent whole, under an empty version line.
/// Changed subagent files are fetched in a second round trip, only when there
/// are any.
fn remote_command(config_home: &str, session_id: &str, cached: Option<&ParentRead>) -> String {
    let cached = cached.and_then(|p| Some((p, p.version.as_deref().filter(|v| is_safe_version(v))?)));
    let compare = cached
        .map(|(_, known)| format!("[ \"$v\" = '{known}' ] && {{ echo '{UNCHANGED_MARKER}'; exit 0; }}; "))
        .unwrap_or_default();
    let resume = cached
        .filter(|(p, _)| p.offset > 0)
        .map(|(p, known)| {
            format!(
                "[ \"${{v##* }}\" = '{inode}' ] && [ \"${{v%% *}}\" -ge {offset} ] && {{ printf '%s\\n' '{RESUMED_MARKER}' \"$v\"; tail -c +{first} \"$1\"; exit 0; }}; ",
                inode = version_inode(known),
                offset = p.offset,
                first = p.resume_from() + 1,
            )
        })
        .unwrap_or_default();
    format!(
        concat!(
            "set -- {home}/projects/*/{id}.jsonl; [ -f \"$1\" ] || exit 0; ",
            "find \"${{1%.jsonl}}/subagents\" -maxdepth 1 -type f -name '*.jsonl' {listing} 2>/dev/null; ",
            "echo '{parent}'; ",
            "v=$(stat -c '%s %Y %i' \"$1\" 2>/dev/null); {compare}{resume}",
            "printf '%s\\n' \"$v\"; cat \"$1\""
        ),
        home = config_home,
        id = session_id,
        listing = LISTING_PRINTF,
        parent = PARENT_MARKER,
        compare = compare,
        resume = resume,
    )
}

/// A listed file directly in this session's `subagents/` folder; anything
/// else (an odd file name splitting a row) is dropped.
fn is_session_subagent(path: &str, session_id: &str) -> bool {
    path.rsplit_once('/')
        .is_some_and(|(dir, name)| !name.is_empty() && dir.ends_with(&format!("/{session_id}/subagents")))
}

/// What the remote sent of the parent transcript.
#[derive(Debug, PartialEq)]
enum RemoteParent<'a> {
    Unchanged,
    Resumed { version: Option<String>, bytes: &'a [u8] },
    Whole { version: Option<String>, content: &'a [u8] },
}

fn split_line(bytes: &[u8]) -> Option<(&str, &[u8])> {
    let end = bytes.iter().position(|b| *b == b'\n')?;
    Some((std::str::from_utf8(&bytes[..end]).ok()?.trim(), &bytes[end + 1..]))
}

/// `None` when the parent transcript doesn't exist.
fn parse_remote<'a>(out: &'a [u8], session_id: &str) -> Option<(RemoteParent<'a>, Vec<FileListing>)> {
    let marker = out.windows(PARENT_MARKER.len()).position(|w| w == PARENT_MARKER.as_bytes())?;
    let (_, sent) = split_line(&out[marker..])?;
    let safe = |version: &str| is_safe_version(version).then(|| version.to_string());
    let parent = match split_line(sent)? {
        (UNCHANGED_MARKER, _) => RemoteParent::Unchanged,
        (RESUMED_MARKER, rest) => {
            let (version, bytes) = split_line(rest)?;
            RemoteParent::Resumed { version: safe(version), bytes }
        }
        (version, content) => RemoteParent::Whole { version: safe(version), content },
    };
    let listing = parse_listing(&String::from_utf8_lossy(&out[..marker]))
        .into_iter()
        .filter(|l| is_session_subagent(&l.path, session_id))
        .collect();
    Some((parent, listing))
}

/// Bring `parent` up to date and list the subagents. A transcript replaced in
/// place by one at least as long only shows once its bytes are here, and costs
/// a second `capture` to read it whole.
fn refresh_remote(
    config_home: &str,
    session_id: &str,
    parent: &mut Option<ParentRead>,
    capture: impl Fn(&str) -> Result<Vec<u8>, String>,
) -> Result<Vec<FileListing>, String> {
    loop {
        let out = capture(&remote_command(config_home, session_id, parent.as_ref()))?;
        let Some((sent, listing)) = parse_remote(&out, session_id) else {
            *parent = None;
            return Ok(Vec::new());
        };
        if parent.is_none() && !matches!(sent, RemoteParent::Whole { .. }) {
            return Err("the host sent no transcript content".into());
        }
        match sent {
            RemoteParent::Unchanged => {}
            RemoteParent::Whole { version, content } => *parent = ParentRead::parse(version, content),
            RemoteParent::Resumed { version, bytes } => {
                if !parent.as_mut().is_some_and(|p| p.resume(version, bytes)) {
                    *parent = None;
                    continue;
                }
            }
        }
        return Ok(listing);
    }
}

fn read_remote(host: &str, config_dir: Option<&str>, session_id: &str, known_version: Option<&str>, caches: Caches) -> Result<SessionStatsRead, String> {
    caches.parents.with_parent(host, session_id, |parent| {
        let capture = |command: &str| ssh_capture_bytes(host, command, None);
        let listing = refresh_remote(&remote_config_home(config_dir), session_id, parent, capture)?;
        read_session(host, session_id, known_version, parent.as_ref(), &listing, |paths| remote_fetch(host, paths), caches.files)
    })
}

pub(crate) fn validate(session_id: &str) -> Result<(), String> {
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

    fn parent(version: Option<&str>, content: impl AsRef<[u8]>) -> Option<ParentRead> {
        ParentRead::parse(version.map(str::to_string), content.as_ref())
    }

    fn cached_version(parents: &SessionStatsCache, host: &str, session_id: &str) -> Option<String> {
        parents.lock().get(&(host.to_string(), session_id.to_string())).and_then(|p| p.version.clone())
    }

    fn chip_days(content: &str) -> Vec<DayModel> {
        let (_, days) = parent(None, content).unwrap().summary();
        session_days(&[Transcript { path: "s1", parent: true, days: &days }])
    }

    fn parse(lines: &[&str]) -> SessionStats {
        parent(None, lines.join("\n")).unwrap().summary().0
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
        let s = parent(None, &content).unwrap().summary().0;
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
    /// SSH round trip), none at all when nothing changed.
    #[test]
    fn read_session_fetches_only_stale_subagents() {
        const A: &str = "/h/.claude/projects/p/s1/subagents/agent-a.jsonl";
        const B: &str = "/h/.claude/projects/p/s1/subagents/agent-b.jsonl";
        let files = UsageCache::default();
        let fetched: RefCell<Vec<Vec<String>>> = RefCell::new(Vec::new());
        let fetch = |contents: Vec<(&'static str, String)>| {
            let fetched = &fetched;
            move |paths: &[String]| {
                fetched.borrow_mut().push(paths.to_vec());
                Ok(contents.into_iter().map(|(p, c)| (p.to_string(), parse_file(Cursor::new(c)))).collect())
            }
        };
        let parent = parent(Some("1 1 1"), keyed("msg_A", 1, 1));
        let read = |entries: &[(&str, u64)], contents, known: Option<&str>| {
            read_session("vps", "s1", known, parent.as_ref(), &listing(entries), fetch(contents), &files).unwrap()
        };

        let (v1, stats) = fresh_stats(read(
            &[(A, 1), (B, 1)],
            vec![(A, keyed("msg_B", 10, 1)), (B, keyed("msg_C", 100, 1))],
            None,
        ));
        assert_eq!(total_input(&stats.days), 111);
        assert_eq!(fetched.borrow().last().map(|p| p.len()), Some(2));

        let unchanged = read(&[(A, 1), (B, 1)], vec![], v1.as_deref());
        assert_eq!(unchanged, SessionStatsRead::Unchanged);
        assert_eq!(fetched.borrow().len(), 1, "nothing stale, no fetch");

        let (v2, stats) = fresh_stats(read(
            &[(A, 1), (B, 2)],
            vec![(B, [keyed("msg_C", 100, 1), keyed("msg_E", 200, 1)].join("\n"))],
            v1.as_deref(),
        ));
        assert_eq!(fetched.borrow().last(), Some(&vec![B.to_string()]));
        assert_eq!(total_input(&stats.days), 311);
        assert_ne!(v2, v1);
    }

    #[test]
    fn a_parent_without_a_version_is_never_cached() {
        let parents = SessionStatsCache::default();
        parents.with_parent("vps", "s1", |p| *p = parent(None, ASSISTANT));
        assert_eq!(parents.lock().len(), 0);
    }

    #[test]
    fn remote_command_lists_subagents_then_the_parent_and_embeds_only_a_safe_version() {
        let cmd = remote_command("~/.claude", "abc-123", parent(Some("10 1700000000 7"), ASSISTANT).as_ref());
        assert!(cmd.starts_with("set -- ~/.claude/projects/*/abc-123.jsonl; [ -f \"$1\" ] || exit 0; "));
        assert!(cmd.contains(&format!(
            "find \"${{1%.jsonl}}/subagents\" -maxdepth 1 -type f -name '*.jsonl' {LISTING_PRINTF} 2>/dev/null; echo '::ATELIER_PARENT::';"
        )));
        assert!(cmd.contains(
            "[ \"$v\" = '10 1700000000 7' ] && { echo '::ATELIER_UNCHANGED::'; exit 0; };"
        ));
        assert!(cmd.contains("stat -c '%s %Y %i' \"$1\" 2>/dev/null"));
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
            let cached = parent(known, format!("{ASSISTANT}\n"));
            let cmd = remote_command("~/.claude", "abc", cached.as_ref());
            assert!(!cmd.contains(UNCHANGED_MARKER) && !cmd.contains(RESUMED_MARKER), "{known:?}");
            assert!(cmd.ends_with("printf '%s\\n' \"$v\"; cat \"$1\""));
        }
    }

    #[test]
    fn parse_remote_outputs() {
        assert!(parse_remote(b"", "s1").is_none());
        assert!(parse_remote(format!("{PARENT_MARKER}\n").as_bytes(), "s1").is_none());

        let out = format!("/p/s1/subagents/agent-a.jsonl\t12\t1700000000.5\n{PARENT_MARKER}\n{UNCHANGED_MARKER}\n");
        let (sent, listing) = parse_remote(out.as_bytes(), "s1").unwrap();
        assert_eq!(sent, RemoteParent::Unchanged);
        assert_eq!(
            listing,
            vec![FileListing { path: "/p/s1/subagents/agent-a.jsonl".into(), size: 12, mtime: "1700000000.5".into() }]
        );

        let out = format!("{PARENT_MARKER}\n12 1700000000 7\n{ASSISTANT}");
        let (sent, listing) = parse_remote(out.as_bytes(), "s1").unwrap();
        assert!(listing.is_empty());
        assert_eq!(sent, RemoteParent::Whole { version: Some("12 1700000000 7".into()), content: ASSISTANT.as_bytes() });

        let mut out = format!("{PARENT_MARKER}\n{RESUMED_MARKER}\n12 1700000000 7\n").into_bytes();
        out.extend_from_slice(b"\xa9\n{");
        let (sent, _) = parse_remote(&out, "s1").unwrap();
        assert_eq!(sent, RemoteParent::Resumed { version: Some("12 1700000000 7".into()), bytes: b"\xa9\n{" });
    }

    #[test]
    fn parse_remote_drops_an_empty_or_unsafe_version() {
        for line in ["", "12 abc"] {
            let out = format!("{PARENT_MARKER}\n{line}\n{ASSISTANT}\n");
            let content = format!("{ASSISTANT}\n");
            let (sent, _) = parse_remote(out.as_bytes(), "s1").unwrap();
            assert_eq!(sent, RemoteParent::Whole { version: None, content: content.as_bytes() });
        }
    }

    #[test]
    fn transcript_content_never_passes_for_a_marker() {
        for marker in [UNCHANGED_MARKER, RESUMED_MARKER, PARENT_MARKER] {
            for version in ["", "9 9 9"] {
                let content = format!("{marker}\n1 1 1\n");
                let out = format!("{PARENT_MARKER}\n{version}\n{content}");
                let (sent, _) = parse_remote(out.as_bytes(), "s1").unwrap();
                let version = is_safe_version(version).then(|| version.to_string());
                assert_eq!(sent, RemoteParent::Whole { version, content: content.as_bytes() });
            }
        }
    }

    #[test]
    fn a_remote_read_without_a_parent_or_with_a_blank_one_drops_the_cached_parent() {
        for out in [String::new(), format!("{PARENT_MARKER}\n0 1 1\n \n")] {
            let mut cached = parent(Some("1 1 1"), ASSISTANT);
            refresh_remote("~/.claude", "s1", &mut cached, |_| Ok(out.clone().into_bytes())).unwrap();
            assert!(cached.is_none());
        }
        let read = read_session("vps", "s1", None, None, &[], |_| unreachable!(), &UsageCache::default());
        assert_eq!(read, Ok(SessionStatsRead::Missing));
    }

    fn cache_parent(parents: &SessionStatsCache, host: &str, session_id: &str) {
        parents.with_parent(host, session_id, |p| *p = parent(Some("1 1 1"), ASSISTANT));
    }

    #[test]
    fn a_failed_read_keeps_the_cached_parent() {
        let parents = SessionStatsCache::default();
        cache_parent(&parents, "vps", "s1");
        let read = parents.with_parent("vps", "s1", |p| refresh_remote("~/.claude", "s1", p, |_| Err("down".into())));
        assert_eq!(read, Err("down".to_string()));
        assert!(cached_version(&parents, "vps", "s1").is_some());
    }

    /// `/proc/self/mem` is a file that opens, then fails to read, even as root.
    #[cfg(target_os = "linux")]
    #[test]
    fn an_unreadable_local_transcript_is_an_error_and_keeps_the_cached_parent() {
        let dir = temp_dir("unreadable");
        fs::create_dir_all(dir.join("p")).unwrap();
        std::os::unix::fs::symlink("/proc/self/mem", dir.join("p").join("s1.jsonl")).unwrap();
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        cache_parent(&parents, LOCAL_HOST, "s1");
        assert!(read_local(&dir, "s1", None, caches(&files, &parents)).is_err());
        assert!(cached_version(&parents, LOCAL_HOST, "s1").is_some());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_host_that_resumes_or_skips_a_parent_never_offered_is_an_error() {
        for answer in [format!("{RESUMED_MARKER}\n9 9 9\nx\n"), format!("{UNCHANGED_MARKER}\n")] {
            let trips = RefCell::new(0);
            let mut none = None;
            let read = refresh_remote("~/.claude", "s1", &mut none, |_| {
                *trips.borrow_mut() += 1;
                assert!(*trips.borrow() < 3, "endless round trips");
                Ok(format!("{PARENT_MARKER}\n{answer}").into_bytes())
            });
            assert!(read.is_err());
            assert_eq!(trips.into_inner(), 1);
        }
    }

    #[test]
    fn a_missing_transcript_or_a_closed_pane_drops_the_cached_parent() {
        let dir = temp_dir("evict");
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        cache_parent(&parents, LOCAL_HOST, "gone");
        assert_eq!(read_local(&dir, "gone", None, caches(&files, &parents)).unwrap(), SessionStatsRead::Missing);
        assert_eq!(cached_version(&parents, LOCAL_HOST, "gone"), None);

        cache_parent(&parents, LOCAL_HOST, "s1");
        cache_parent(&parents, "vps", "s1");
        cache_parent(&parents, "vps", "s2");
        parents.forget("s1");
        assert_eq!(parents.lock().len(), 1);
        assert!(cached_version(&parents, "vps", "s2").is_some());
        let _ = fs::remove_dir_all(dir);
    }

    /// Every line shape the parse reads, ids repeated across lines and days,
    /// multi-byte text, garbage, CRLF, invalid UTF-8 and a longer-than-tail line.
    fn varied_transcript() -> Vec<u8> {
        let lines = [
            multi_line_transcript(),
            r#"{"type":"user","timestamp":"2026-10-01T10:00:00Z","message":{"content":"héé 🦀 日本"}}"#.into(),
            "not json\n\n  \r".into(),
            ASSISTANT.into(),
            format!(r#"{{"type":"user","timestamp":"2026-10-01T10:01:00Z","message":{{"content":"{}"}}}}"#, "é".repeat(TAIL_BYTES)),
            keyed("msg_A", 3, 50),
            r#"{"type":"system","subtype":"turn_duration","durationMs":5000,"timestamp":"2026-10-01T10:00:06Z"}"#.into(),
            keyed("msg_Z", 4, 1),
        ];
        let mut bytes = lines.join("\n").into_bytes();
        bytes.extend_from_slice(b"\n\xff\xe2\x82\n");
        bytes.extend_from_slice(keyed("msg_Z", 4, 9).as_bytes());
        bytes
    }

    fn assert_same_as_full_parse(resumed: Option<&ParentRead>, content: &[u8], context: &str) {
        let full = parent(Some("1 1 1"), content);
        assert_eq!(resumed.map(ParentRead::summary), full.as_ref().map(ParentRead::summary), "{context}");
        assert_eq!(resumed.map(|p| (p.offset, &p.tail)), full.as_ref().map(|p| (p.offset, &p.tail)), "{context}");
    }

    #[test]
    fn any_split_of_a_transcript_parses_like_the_whole() {
        let content = varied_transcript();
        let mut seed = 0x9e37_79b9_7f4a_7c15_u64;
        let mut random = |below: usize| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % below as u64) as usize
        };
        for round in 0..200 {
            let mut cuts: Vec<usize> = (0..1 + random(12)).map(|_| 1 + random(content.len())).collect();
            cuts.push(content.len());
            cuts.sort_unstable();
            let mut resumed = parent(Some("1 1 1"), &content[..cuts[0]]).unwrap();
            for &cut in &cuts {
                assert!(resumed.resume(Some("1 1 1".into()), &content[resumed.resume_from() as usize..cut]));
                assert_same_as_full_parse(Some(&resumed), &content[..cut], &format!("round {round}, cuts {cuts:?}, at {cut}"));
            }
        }
    }

    #[test]
    fn a_complete_last_line_without_a_newline_shows_and_counts_once() {
        let first = keyed("msg_A", 1, 1);
        let unkeyed = format!("{first}\n{ASSISTANT}");
        let mut p = parent(Some("1 1 1"), &unkeyed).unwrap();
        assert_eq!(p.summary().0.latest_context_tokens, Some(1210));
        let grown = format!("{unkeyed}\n{first}\n");
        assert!(p.resume(None, &grown.as_bytes()[p.resume_from() as usize..]));
        let (_, days) = p.summary();
        assert_eq!(days.iter().map(|d| d.unkeyed.messages).sum::<u64>(), 1);
    }

    #[test]
    fn the_retained_tail_is_bounded() {
        let mut p = parent(Some("1 1 1"), format!("{}\n", "x".repeat(3 * TAIL_BYTES))).unwrap();
        p.append(None, format!("{ASSISTANT}\n").repeat(100).as_bytes());
        assert_eq!(p.tail.len(), TAIL_BYTES);
    }

    /// The transcript's content at each step of a session's life.
    fn transcript_changes() -> Vec<(&'static str, Vec<u8>)> {
        let lines = |ids: &[&str]| ids.iter().map(|id| keyed(id, 7, 1) + "\n").collect::<String>().into_bytes();
        let torn = [lines(&["a", "b", "c"]), "{\"é".as_bytes()[..3].to_vec()].concat();
        vec![
            ("first", lines(&["a", "b"])),
            ("appended, torn mid-character", torn),
            ("line completed", lines(&["a", "b", "c", "d"])),
            ("truncated", lines(&["a"])),
            ("replaced by a longer one", lines(&["x", "y", "z", "w", "v"])),
            ("replaced by one of the same size", lines(&["x", "y", "z", "w", "u"])),
            ("emptied", Vec::new()),
            ("written again, unfinished", keyed("a", 7, 1).into_bytes()),
            ("blanked before any line was finished", b" \n".to_vec()),
        ]
    }

    /// Rewrite in place with an mtime a remote `stat`, which counts in
    /// seconds, sees as newer.
    fn write_later(file: &Path, content: &[u8]) {
        let before = fs::metadata(file).and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH);
        fs::write(file, content).unwrap();
        let file = fs::File::options().write(true).open(file).unwrap();
        file.set_modified(before + std::time::Duration::from_secs(2)).unwrap();
    }

    #[test]
    fn read_local_follows_appends_truncation_and_replacement() {
        let dir = temp_dir("follow");
        let file = dir.join("p").join("s1.jsonl");
        fs::create_dir_all(dir.join("p")).unwrap();
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        for (step, content) in transcript_changes() {
            write_later(&file, &content);
            read_local(&dir, "s1", None, caches(&files, &parents)).unwrap();
            let guard = parents.lock();
            assert_same_as_full_parse(guard.get(&(LOCAL_HOST.to_string(), "s1".to_string())), &content, step);
        }
        let _ = fs::remove_dir_all(dir);
    }

    /// The lines already parsed are doctored in the cache: they only survive
    /// a read that doesn't parse them again.
    #[test]
    fn read_local_parses_only_the_appended_lines() {
        let dir = temp_dir("append");
        let file = dir.join("p").join("s1.jsonl");
        fs::create_dir_all(dir.join("p")).unwrap();
        fs::write(&file, keyed("msg_A", 1, 1) + "\n").unwrap();
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        read_local(&dir, "s1", None, caches(&files, &parents)).unwrap();
        parents.with_parent(LOCAL_HOST, "s1", |p| {
            p.as_mut().unwrap().buckets.visit(&serde_json::from_str(&keyed("msg_A", 5000, 1)).unwrap());
        });
        fs::write(&file, keyed("msg_A", 1, 1) + "\n" + &keyed("msg_B", 20, 1) + "\n").unwrap();
        let (_, stats) = fresh_stats(read_local(&dir, "s1", None, caches(&files, &parents)).unwrap());
        assert_eq!(total_input(&stats.days), 5020);
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn read_local_rereads_another_inode_with_the_same_tail() {
        let dir = temp_dir("inode");
        let file = dir.join("p").join("s1.jsonl");
        fs::create_dir_all(dir.join("p")).unwrap();
        let rest = format!("{ASSISTANT}\n").repeat(TAIL_BYTES / ASSISTANT.len() + 1);
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        fs::write(&file, keyed("msg_A", 1, 1) + "\n" + &rest).unwrap();
        read_local(&dir, "s1", None, caches(&files, &parents)).unwrap();
        let replacement = keyed("msg_A", 9, 1) + "\n" + &rest;
        fs::write(dir.join("next"), &replacement).unwrap();
        fs::rename(dir.join("next"), &file).unwrap();
        let (_, stats) = fresh_stats(read_local(&dir, "s1", None, caches(&files, &parents)).unwrap());
        assert_eq!(stats.days, chip_days(&replacement));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn concurrent_reads_of_one_session_count_each_line_once() {
        let dir = temp_dir("concurrent");
        let file = dir.join("p").join("s1.jsonl");
        fs::create_dir_all(dir.join("p")).unwrap();
        let (files, parents) = (UsageCache::default(), SessionStatsCache::default());
        let mut content = String::new();
        for round in 1..=20 {
            content += &format!("{ASSISTANT}\n");
            fs::write(&file, &content).unwrap();
            std::thread::scope(|scope| {
                for _ in 0..4 {
                    scope.spawn(|| {
                        let (_, stats) = fresh_stats(read_local(&dir, "s1", None, caches(&files, &parents)).unwrap());
                        assert_eq!(total_input(&stats.days), 10 * round);
                    });
                }
            });
        }
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "linux")]
    mod remote_shell {
        use super::*;

        fn run(command: &str, path: Option<&Path>) -> Vec<u8> {
            let mut sh = std::process::Command::new("sh");
            if let Some(path) = path {
                sh.env("PATH", format!("{}:/usr/bin:/bin", path.display()));
            }
            let out = sh.args(["-c", command]).output().unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
            out.stdout
        }

        fn sent(out: &[u8]) -> &'static str {
            match parse_remote(out, "s1").map(|(p, _)| p) {
                None => "missing",
                Some(RemoteParent::Unchanged) => "unchanged",
                Some(RemoteParent::Resumed { .. }) => "resumed",
                Some(RemoteParent::Whole { .. }) => "whole",
            }
        }

        /// One refresh through a local shell; returns what each round trip sent.
        fn refresh(home: &Path, parent: &mut Option<ParentRead>, path: Option<&Path>) -> Vec<&'static str> {
            let trips = RefCell::new(Vec::new());
            refresh_remote(&remote_config_home(home.to_str()), "s1", parent, |command| {
                let out = run(command, path);
                trips.borrow_mut().push(sent(&out));
                Ok(out)
            })
            .unwrap();
            trips.into_inner()
        }

        fn setup(name: &str) -> (PathBuf, PathBuf) {
            let home = temp_dir(name);
            fs::create_dir_all(home.join("projects").join("p")).unwrap();
            let file = home.join("projects").join("p").join("s1.jsonl");
            (home, file)
        }

        #[test]
        fn follows_appends_truncation_and_replacement() {
            let (home, file) = setup("remote_follow");
            let mut parent = None;
            let mut trips = Vec::new();
            for (step, content) in transcript_changes() {
                write_later(&file, &content);
                trips.push((step, refresh(&home, &mut parent, None)));
                assert_same_as_full_parse(parent.as_ref(), &content, step);
                if parent.is_some() {
                    assert_eq!(refresh(&home, &mut parent, None), ["unchanged"], "{step}");
                    assert_same_as_full_parse(parent.as_ref(), &content, step);
                }
            }
            assert_eq!(
                trips,
                [
                    ("first", vec!["whole"]),
                    ("appended, torn mid-character", vec!["resumed"]),
                    ("line completed", vec!["resumed"]),
                    ("truncated", vec!["whole"]),
                    ("replaced by a longer one", vec!["resumed", "whole"]),
                    ("replaced by one of the same size", vec!["resumed", "whole"]),
                    ("emptied", vec!["whole"]),
                    ("written again, unfinished", vec!["whole"]),
                    ("blanked before any line was finished", vec!["whole"]),
                ]
            );
            let _ = fs::remove_dir_all(home);
        }

        #[test]
        fn sends_only_the_tail_and_the_new_bytes() {
            let (home, file) = setup("remote_bytes");
            let content = (keyed("msg_A", 1, 1) + "\n").repeat(1000);
            fs::write(&file, &content).unwrap();
            let mut parent = None;
            refresh(&home, &mut parent, None);
            let line = keyed("msg_B", 1, 1) + "\n";
            fs::write(&file, content + &line).unwrap();
            let out = run(&remote_command(&remote_config_home(home.to_str()), "s1", parent.as_ref()), None);
            let Some((RemoteParent::Resumed { bytes, .. }, _)) = parse_remote(&out, "s1") else { panic!("expected resumed") };
            assert_eq!(bytes.len(), TAIL_BYTES + line.len());
            let _ = fs::remove_dir_all(home);
        }

        #[test]
        fn another_inode_is_read_whole_in_one_round_trip() {
            let (home, file) = setup("remote_inode");
            fs::write(&file, keyed("msg_A", 1, 1) + "\n").unwrap();
            let mut parent = None;
            refresh(&home, &mut parent, None);
            let next = home.join("next");
            let content = keyed("msg_A", 1, 1) + "\n" + &keyed("msg_B", 1, 1) + "\n";
            fs::write(&next, &content).unwrap();
            fs::rename(&next, &file).unwrap();
            assert_eq!(refresh(&home, &mut parent, None), ["whole"]);
            assert_same_as_full_parse(parent.as_ref(), content.as_bytes(), "renamed over");
            let _ = fs::remove_dir_all(home);
        }

        #[test]
        fn a_host_without_gnu_stat_is_read_whole_every_time() {
            use std::os::unix::fs::PermissionsExt;
            let (home, file) = setup("remote_stat");
            let bin = home.join("bin");
            fs::create_dir_all(&bin).unwrap();
            fs::write(bin.join("stat"), "#!/bin/sh\nexit 1\n").unwrap();
            fs::set_permissions(bin.join("stat"), fs::Permissions::from_mode(0o755)).unwrap();
            fs::write(&file, keyed("msg_A", 1, 1) + "\n").unwrap();
            let mut parent = parent(Some("1 1 1"), ASSISTANT.to_string() + "\n");
            for _ in 0..2 {
                assert_eq!(refresh(&home, &mut parent, Some(&bin)), ["whole"]);
                assert_eq!(parent.as_ref().unwrap().version, None);
            }
            let _ = fs::remove_dir_all(home);
        }
    }

    #[test]
    fn a_parent_only_change_reuses_every_cached_subagent() {
        const A: &str = "/h/.claude/projects/p/s1/subagents/agent-a.jsonl";
        let files = UsageCache::default();
        let entries = listing(&[(A, 1)]);
        let fetch_a = |_: &[String]| Ok(HashMap::from([(A.to_string(), parse_file(Cursor::new(keyed("msg_B", 10, 1))))]));
        let first = parent(Some("1 1 1"), keyed("msg_A", 1, 1));
        let (v1, _) = fresh_stats(read_session("vps", "s1", None, first.as_ref(), &entries, fetch_a, &files).unwrap());

        let second = parent(Some("2 2 1"), [keyed("msg_A", 1, 1), keyed("msg_C", 100, 1)].join("\n"));
        let (v2, stats) = fresh_stats(
            read_session("vps", "s1", v1.as_deref(), second.as_ref(), &entries, |_| unreachable!(), &files).unwrap(),
        );
        assert_eq!(total_input(&stats.days), 111);
        assert_ne!(v2, v1);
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
        let (_, listing) = parse_remote(out.as_bytes(), "s1").unwrap();
        assert_eq!(listing.iter().map(|l| l.path.as_str()).collect::<Vec<_>>(), ["/h/p/s1/subagents/agent-a.jsonl"]);
    }

    #[test]
    fn validate_rejects_ids_that_could_escape_the_glob() {
        assert_eq!(validate("../etc"), Err("invalid session id".to_string()));
        assert_eq!(validate("a;b"), Err("invalid session id".to_string()));
        assert_eq!(validate("abc-123"), Ok(()));
    }
}
