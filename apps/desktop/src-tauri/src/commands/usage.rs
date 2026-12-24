use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufRead, Write};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::UNIX_EPOCH;

use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use super::claude_config_dir::{local_projects_dir, profile_dir, remote_config_home};
use super::ssh::{check_ssh_output, ssh_exec_own_connection, SERVER_ALIVE_OPTS};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageTotals {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_creation_tokens: u64,
    pub messages: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DayModel {
    pub date: String,
    pub model: String,
    pub totals: UsageTotals,
    pub session_ids: Vec<String>,
}

/// Input, output, cache-read and cache-creation tokens of one message; an
/// array rather than a struct so the per-message cache stays small on disk.
pub type MessageTokens = [u64; 4];
const OUTPUT_TOKENS: usize = 1;

/// One transcript's usage for a date×model, keeping each message id's tokens
/// so the merge can count a message shared by several files only once.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileDay {
    pub date: String,
    pub model: String,
    pub session_ids: Vec<String>,
    /// Lines without a message id, which can't be matched across files.
    pub unkeyed: UsageTotals,
    pub messages: HashMap<String, MessageTokens>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileStats {
    pub size: u64,
    pub mtime: String,
    pub days: Vec<FileDay>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageStats {
    pub days: Vec<DayModel>,
    /// Per-session usage, for attributing a session's tokens to whichever
    /// Claude account was active when that session was launched (`session_id`
    /// matches the session UUID Atelier assigns via `--session-id`/`--resume`).
    pub files: Vec<FileUsage>,
}

/// One session's usage: its own transcript plus its subagents' (`days`
/// includes both), with each subagent's own share in `subagents`.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileUsage {
    pub session_id: Option<String>,
    pub days: Vec<DayModel>,
    pub subagents: Vec<Vec<DayModel>>,
}

/// The session a transcript belongs to, independent of the OS path
/// separator: the `<uuid>` in `<uuid>.jsonl`, or for a subagent the `<uuid>`
/// folder holding its `subagents/` — so a subagent is credited to its session
/// even when the parent transcript itself is gone.
fn session_id_from_path(path: &str) -> Option<String> {
    let path = std::path::Path::new(path);
    let name = if is_subagent_transcript(path) {
        path.parent()?.parent()?.file_name()?
    } else {
        path.file_stem()?
    };
    Some(name.to_string_lossy().into_owned())
}

/// Claude Code keeps a session's subagent transcripts in
/// `<session>/subagents/agent-*.jsonl`, next to the parent's `<session>.jsonl`.
fn is_subagent_transcript(path: impl AsRef<std::path::Path>) -> bool {
    path.as_ref().parent().and_then(|p| p.file_name()).is_some_and(|n| n == "subagents")
}

/// Sum day×model buckets from several sources into one sorted list.
fn sum_days<'a>(days: impl IntoIterator<Item = &'a DayModel>) -> Vec<DayModel> {
    let mut map: HashMap<(String, String), (UsageTotals, HashSet<String>)> = HashMap::new();
    for d in days {
        let entry = map.entry((d.date.clone(), d.model.clone())).or_default();
        add_totals(&mut entry.0, &d.totals);
        entry.1.extend(d.session_ids.iter().cloned());
    }
    let mut out: Vec<DayModel> = map
        .into_iter()
        .map(|((date, model), (totals, ids))| {
            let mut session_ids: Vec<String> = ids.into_iter().collect();
            session_ids.sort();
            DayModel { date, model, totals, session_ids }
        })
        .collect();
    out.sort_by(|a, b| (&a.date, &a.model).cmp(&(&b.date, &b.model)));
    out
}

fn message_totals(t: &MessageTokens) -> UsageTotals {
    UsageTotals {
        input_tokens: t[0],
        output_tokens: t[OUTPUT_TOKENS],
        cache_read_tokens: t[2],
        cache_creation_tokens: t[3],
        messages: 1,
    }
}

/// A file's day×model buckets, counting only the message ids it `owns`.
fn owned_days(days: &[FileDay], owns: impl Fn(&str) -> bool) -> Vec<DayModel> {
    days.iter()
        .filter_map(|d| {
            let mut totals = d.unkeyed.clone();
            for (id, t) in &d.messages {
                if owns(id) {
                    add_totals(&mut totals, &message_totals(t));
                }
            }
            (totals.messages > 0).then(|| DayModel {
                date: d.date.clone(),
                model: d.model.clone(),
                totals,
                session_ids: d.session_ids.clone(),
            })
        })
        .collect()
}

/// Bucket an ISO-8601 UTC timestamp by the machine's LOCAL calendar date, so a
/// day's usage matches what the user saw on their own clock (the frontend also
/// buckets locally). Falls back to the raw UTC `YYYY-MM-DD` slice when the
/// timestamp can't be parsed. Caller guarantees `ts.len() >= 10`.
fn local_date(ts: &str) -> String {
    match DateTime::parse_from_rfc3339(ts) {
        Ok(dt) => dt.with_timezone(&Local).format("%Y-%m-%d").to_string(),
        Err(_) => ts[..10].to_string(),
    }
}

/// Day×model usage buckets built up one parsed transcript line at a time, so
/// a caller that also reads other fields from each line (`session_stats`)
/// parses the JSON once and still gets numbers identical to the ledger's.
///
/// Claude Code writes one assistant message as several lines sharing a
/// `message.id`, each repeating `usage` (only `output_tokens` grows as the
/// message streams). Lines with an id are therefore held until `finish`, the
/// last one seen per id winning; lines without an id count individually.
/// This dedupes within one file only: which file owns an id that several
/// transcripts share is decided in `merge`.
#[derive(Default, Clone)]
pub(crate) struct DayBuckets {
    buckets: HashMap<(String, String), FileDay>,
    by_message: HashMap<String, MessageUsage>,
}

#[derive(Clone)]
struct MessageUsage {
    key: (String, String),
    session: String,
    tokens: MessageTokens,
}

impl DayBuckets {
    /// Lines without `message.usage` (user messages, summaries) are skipped.
    pub(crate) fn visit(&mut self, v: &Value) {
        let usage = &v["message"]["usage"];
        if !usage.is_object() {
            return;
        }
        let ts = v["timestamp"].as_str().unwrap_or("");
        if ts.len() < 10 {
            return;
        }
        let field = |k: &str| usage[k].as_u64().unwrap_or(0);
        let message = MessageUsage {
            key: (local_date(ts), v["message"]["model"].as_str().unwrap_or("unknown").to_string()),
            session: v["sessionId"].as_str().unwrap_or("").to_string(),
            tokens: [
                field("input_tokens"),
                field("output_tokens"),
                field("cache_read_input_tokens"),
                field("cache_creation_input_tokens"),
            ],
        };
        match v["message"]["id"].as_str().filter(|id| !id.is_empty()) {
            Some(id) => {
                self.by_message.insert(id.to_string(), message);
            }
            None => {
                let day = self.bucket(message.key, message.session);
                add_totals(&mut day.unkeyed, &message_totals(&message.tokens));
            }
        }
    }

    fn bucket(&mut self, key: (String, String), session: String) -> &mut FileDay {
        let day = self.buckets.entry(key).or_insert_with_key(|(date, model)| FileDay {
            date: date.clone(),
            model: model.clone(),
            session_ids: Vec::new(),
            unkeyed: UsageTotals::default(),
            messages: HashMap::new(),
        });
        if !session.is_empty() && !day.session_ids.contains(&session) {
            day.session_ids.push(session);
        }
        day
    }

    pub(crate) fn into_file_days(mut self) -> Vec<FileDay> {
        for (id, m) in std::mem::take(&mut self.by_message) {
            self.bucket(m.key, m.session).messages.insert(id, m.tokens);
        }
        let mut days: Vec<FileDay> = self.buckets.into_values().collect();
        for d in &mut days {
            d.session_ids.sort();
        }
        days.sort_by(|a, b| (&a.date, &a.model).cmp(&(&b.date, &b.model)));
        days
    }
}

fn add_totals(t: &mut UsageTotals, d: &UsageTotals) {
    t.input_tokens += d.input_tokens;
    t.output_tokens += d.output_tokens;
    t.cache_read_tokens += d.cache_read_tokens;
    t.cache_creation_tokens += d.cache_creation_tokens;
    t.messages += d.messages;
}

/// Each transcript line is one JSON object; blank and unparseable lines are
/// skipped.
pub(crate) fn for_each_json_line<R: BufRead>(reader: R, mut f: impl FnMut(&Value)) {
    for line in reader.lines() {
        let Ok(line) = line else { continue };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        f(&v);
    }
}

/// Parse one transcript file into day×model usage buckets.
pub fn parse_file<R: BufRead>(reader: R) -> Vec<FileDay> {
    let mut buckets = DayBuckets::default();
    for_each_json_line(reader, |v| buckets.visit(v));
    buckets.into_file_days()
}

/// The `find` format of a listing row, parsed by `parse_listing`.
pub(crate) const LISTING_PRINTF: &str = r"-printf '%p\t%s\t%T@\n'";

/// One row of a remote `find` `LISTING_PRINTF` listing.
#[derive(Debug, PartialEq)]
pub struct FileListing {
    pub path: String,
    pub size: u64,
    pub mtime: String,
}

/// Parse the tab-separated `find` listing. Malformed rows are skipped.
pub fn parse_listing(stdout: &str) -> Vec<FileListing> {
    stdout
        .lines()
        .filter_map(|l| {
            let mut parts = l.splitn(3, '\t');
            let path = parts.next()?.to_string();
            let size = parts.next()?.parse::<u64>().ok()?;
            let mtime = parts.next()?.to_string();
            if path.is_empty() {
                return None;
            }
            Some(FileListing { path, size, mtime })
        })
        .collect()
}

/// Marker emitted before each file in the remote `cat` stream. JSON transcript
/// lines start with `{`, so this never collides with file content.
pub(crate) const FILE_MARKER: &str = "::ATELIER_FILE::";

/// Split a marker-delimited multi-file stream into `(path, content)` chunks.
pub(crate) fn split_marked(stdout: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let mut current: Option<(String, String)> = None;
    for line in stdout.lines() {
        if let Some(path) = line.strip_prefix(FILE_MARKER) {
            if let Some(prev) = current.take() {
                out.push(prev);
            }
            current = Some((path.to_string(), String::new()));
        } else if let Some((_, content)) = current.as_mut() {
            content.push_str(line);
            content.push('\n');
        }
    }
    if let Some(prev) = current.take() {
        out.push(prev);
    }
    out
}

/// Paths in `listing` that are new or whose `(size,mtime)` differs from cache.
pub fn stale_paths(
    listing: &[FileListing],
    cache: &HashMap<String, FileStats>,
) -> Vec<String> {
    listing
        .iter()
        .filter(|l| match cache.get(&l.path) {
            Some(fs) => fs.size != l.size || fs.mtime != l.mtime,
            None => true,
        })
        .map(|l| l.path.clone())
        .collect()
}

/// A file's claim on a message it shares with other transcripts. Fields are
/// compared in declaration order, so the highest rank owns the message.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct OwnerRank<'a> {
    parent: bool,
    output_tokens: u64,
    path: Reverse<&'a str>,
}

/// One transcript's cached usage, as the owner rule ranks it. `path` only
/// has to be unique among the transcripts ranked together.
#[derive(Clone, Copy)]
pub(crate) struct Transcript<'a> {
    pub path: &'a str,
    pub parent: bool,
    pub days: &'a [FileDay],
}

impl<'a> Transcript<'a> {
    pub(crate) fn at(path: &'a str, days: &'a [FileDay]) -> Self {
        Transcript { path, parent: !is_subagent_transcript(path), days }
    }
}

/// Each message id's owner among `files`.
///
/// A subagent transcript repeats messages of its parent or of a sibling
/// subagent (same id, request and timestamp; only a truncated copy's
/// `output_tokens` can differ). Each id is credited to one owner file: the
/// parent session over a subagent, even when the parent's copy is the
/// truncated one; then the most complete copy; then the first path, so the
/// choice doesn't depend on map order.
fn owners<'a>(files: &[Transcript<'a>]) -> HashMap<&'a str, OwnerRank<'a>> {
    let mut owners: HashMap<&str, OwnerRank> = HashMap::new();
    for &Transcript { path, parent, days } in files {
        for d in days {
            for (id, t) in &d.messages {
                let rank = OwnerRank { parent, output_tokens: t[OUTPUT_TOKENS], path: Reverse(path) };
                let best = owners.entry(id).or_insert(rank);
                if rank > *best {
                    *best = rank;
                }
            }
        }
    }
    owners
}

/// One session's usage from its own transcripts alone — what the per-pane
/// stat chip shows.
pub(crate) fn session_days(files: &[Transcript]) -> Vec<DayModel> {
    let owners = owners(files);
    let days: Vec<DayModel> =
        files.iter().flat_map(|t| owned_days(t.days, |id| owners[id].path.0 == t.path)).collect();
    sum_days(&days)
}

/// Merge one host's cached per-file stats into one row per session, counting
/// each message id once (see `owners`). A subagent's tokens fold into its
/// session's row, so they're attributed to that session's workspace and
/// account; the row keeps each subagent's own share for a breakdown.
///
/// The parent always owning shared ids keeps a session's row equal to its
/// stat chip (`session_days`), which only ranks the session's own
/// transcripts. That parity breaks when ids or session ids cross sessions:
/// two parent transcripts sharing ids (a forked or copied session) credit
/// each id to one of them, so the other session's chip exceeds its row; and
/// one session id in two project folders folds both into one row, while the
/// chip reads only the first folder it finds. Neither has been seen in real
/// transcripts.
pub fn merge(submap: &HashMap<String, FileStats>) -> UsageStats {
    let files: Vec<Transcript> = submap.iter().map(|(p, s)| Transcript::at(p, &s.days)).collect();
    let owners = owners(&files);
    let mut sessions: HashMap<Option<String>, (Vec<DayModel>, Vec<Vec<DayModel>>)> = HashMap::new();
    for t in files {
        let owned = owned_days(t.days, |id| owners[id].path.0 == t.path);
        let (session, subagents) = sessions.entry(session_id_from_path(t.path)).or_default();
        if !t.parent && !owned.is_empty() {
            subagents.push(owned.clone());
        }
        session.extend(owned);
    }
    let files: Vec<FileUsage> = sessions
        .into_iter()
        .map(|(session_id, (days, subagents))| FileUsage { session_id, days: sum_days(&days), subagents })
        .collect();
    UsageStats { days: sum_days(files.iter().flat_map(|f| &f.days)), files }
}

/// The `UsageCache` host key for this machine; the others are ssh aliases.
pub(crate) const LOCAL_HOST: &str = "local";

#[derive(Default)]
pub struct UsageCache {
    /// host -> file path -> cached stats.
    pub(crate) files: Mutex<HashMap<String, HashMap<String, FileStats>>>,
    /// Whether `with_fresh_files` added entries the disk copy doesn't have yet.
    unsaved: AtomicBool,
}

fn cache_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    let _ = fs::create_dir_all(&dir);
    Some(dir.join("usage-cache-v3.json"))
}

fn load_disk(app: &AppHandle) -> HashMap<String, HashMap<String, FileStats>> {
    // Cached stats are only re-parsed when a file's size/mtime changes, so a
    // change to how files are counted needs a new name; v1 overcounted (#538),
    // v2 lacked the message ids needed to dedupe across files (#541).
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = fs::remove_file(dir.join("usage-cache.json"));
        let _ = fs::remove_file(dir.join("usage-cache-v2.json"));
    }
    cache_file(app)
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Lock the cache, seeding it from disk only while it is empty, so a refresh
/// doesn't re-read and re-parse the whole file.
pub(crate) fn lock_seeded<'a>(
    app: &AppHandle,
    cache: &'a UsageCache,
) -> MutexGuard<'a, HashMap<String, HashMap<String, FileStats>>> {
    let mut guard = cache.files.lock().unwrap_or_else(|e| e.into_inner());
    if guard.is_empty() {
        *guard = load_disk(app);
    }
    guard
}

fn cached_submap(app: &AppHandle, cache: &UsageCache, host: &str) -> HashMap<String, FileStats> {
    lock_seeded(app, cache).get(host).cloned().unwrap_or_default()
}

/// Bring `listing`'s entries in `host`'s cache up to date, fetching and
/// parsing only the new or changed files, then hand them to `f`: how the
/// per-pane stat chip reads a session's subagents without re-reading
/// hundreds of unchanged ones. Nothing is written to disk here: the entries
/// are marked unsaved, and the ledger's next save writes them. The lock isn't
/// held during `fetch`, which may be an SSH round trip.
pub(crate) fn with_fresh_files<T>(
    cache: &UsageCache,
    host: &str,
    listing: &[FileListing],
    fetch: impl FnOnce(&[String]) -> Result<HashMap<String, Vec<FileDay>>, String>,
    f: impl FnOnce(&[(&str, &FileStats)]) -> T,
) -> Result<T, String> {
    let lock = || cache.files.lock().unwrap_or_else(|e| e.into_inner());
    let stale = stale_paths(listing, lock().get(host).unwrap_or(&HashMap::new()));
    let mut fresh = if stale.is_empty() { HashMap::new() } else { fetch(&stale)? };
    let mut guard = lock();
    let submap = guard.entry(host.to_string()).or_default();
    for l in listing {
        if let Some(days) = fresh.remove(&l.path) {
            submap.insert(l.path.clone(), FileStats { size: l.size, mtime: l.mtime.clone(), days });
            cache.unsaved.store(true, Ordering::Relaxed);
        }
    }
    let files: Vec<(&str, &FileStats)> =
        listing.iter().filter_map(|l| submap.get_key_value(&l.path)).map(|(p, s)| (p.as_str(), s)).collect();
    Ok(f(&files))
}

fn save_disk_at(path: &std::path::Path, map: &HashMap<String, HashMap<String, FileStats>>) {
    if let Ok(s) = serde_json::to_string(map) {
        let _ = fs::write(path, s);
    }
}

/// Recompute one host's submap from a listing: keep unchanged entries, replace
/// stale ones with freshly parsed stats, drop entries whose file disappeared.
fn rebuild_submap(
    listing: &[FileListing],
    old: &HashMap<String, FileStats>,
    fresh: HashMap<String, Vec<FileDay>>, // path -> parsed days for stale files
) -> HashMap<String, FileStats> {
    let mut next: HashMap<String, FileStats> = HashMap::new();
    for l in listing {
        if let Some(days) = fresh.get(&l.path) {
            next.insert(
                l.path.clone(),
                FileStats { size: l.size, mtime: l.mtime.clone(), days: days.clone() },
            );
        } else if let Some(prev) = old.get(&l.path) {
            next.insert(l.path.clone(), prev.clone());
        }
    }
    next
}

/// The default `projects` dir plus each profile's, without duplicates.
fn projects_dirs<T: PartialEq>(config_dirs: &[String], projects_dir: impl Fn(Option<&str>) -> T) -> Vec<T> {
    let mut dirs = vec![projects_dir(None)];
    for d in config_dirs.iter().filter_map(|d| profile_dir(Some(d))) {
        let dir = projects_dir(Some(d));
        if !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    dirs
}

fn remote_projects_dir(config_dir: Option<&str>) -> String {
    format!("{}/projects", remote_config_home(config_dir))
}

pub(crate) fn mtime_nanos(m: &fs::Metadata) -> String {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos().to_string())
        .unwrap_or_default()
}

/// The `*.jsonl` transcripts directly in `dir`, and its subfolders.
pub(crate) fn read_jsonl_dir(dir: &std::path::Path) -> (Vec<FileListing>, Vec<std::path::PathBuf>) {
    let (mut files, mut dirs) = (Vec::new(), Vec::new());
    let Ok(entries) = fs::read_dir(dir) else { return (files, dirs) };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            dirs.push(p);
        } else if p.extension().is_some_and(|x| x == "jsonl") {
            let Ok(m) = e.metadata() else { continue };
            files.push(FileListing { path: p.to_string_lossy().into_owned(), size: m.len(), mtime: mtime_nanos(&m) });
        }
    }
    (files, dirs)
}

fn local_listing(dirs: Vec<std::path::PathBuf>) -> Vec<FileListing> {
    let mut out = Vec::new();
    let mut stack = dirs;
    while let Some(dir) = stack.pop() {
        let (files, dirs) = read_jsonl_dir(&dir);
        out.extend(files);
        stack.extend(dirs);
    }
    out
}

/// Parse local transcripts; one that can't be opened is left out.
pub(crate) fn local_fetch(paths: &[String]) -> HashMap<String, Vec<FileDay>> {
    paths
        .iter()
        .filter_map(|path| {
            let f = fs::File::open(path).ok()?;
            Some((path.clone(), parse_file(std::io::BufReader::new(f))))
        })
        .collect()
}

fn local_usage_inner(old: &HashMap<String, FileStats>, config_dirs: &[String]) -> HashMap<String, FileStats> {
    let listing = local_listing(projects_dirs(config_dirs, local_projects_dir));
    let stale = stale_paths(&listing, old);
    rebuild_submap(&listing, old, local_fetch(&stale))
}

/// Insert `submap` under `host` and persist to disk only if that host's
/// entry changed or `unsaved` entries are pending — a bare "show me usage"
/// call shouldn't rewrite the whole cache file when nothing changed. The
/// in-memory copy can't tell on its own: the stat chip's entries are already
/// in it. A ledger `submap` built from a snapshot taken before a chip read
/// overwrites that read's subagent entries; they're then just re-fetched on
/// the next read, never miscounted.
fn save_if_changed_at(
    path: &std::path::Path,
    guard: &mut HashMap<String, HashMap<String, FileStats>>,
    unsaved: &AtomicBool,
    host: String,
    submap: HashMap<String, FileStats>,
) -> bool {
    let changed = guard.get(&host) != Some(&submap);
    if changed {
        guard.insert(host, submap);
    }
    if unsaved.swap(false, Ordering::Relaxed) || changed {
        save_disk_at(path, guard);
        true
    } else {
        false
    }
}

fn save_if_changed(app: &AppHandle, cache: &UsageCache, host: String, submap: HashMap<String, FileStats>) {
    let mut guard = cache.files.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(p) = cache_file(app) {
        save_if_changed_at(&p, &mut guard, &cache.unsaved, host, submap);
    }
}

#[tauri::command]
pub async fn read_local_usage(
    app: AppHandle,
    cache: State<'_, UsageCache>,
    config_dirs: Vec<String>,
) -> Result<UsageStats, String> {
    let old = cached_submap(&app, &cache, LOCAL_HOST);
    // Parsing ~/.claude/projects can be hundreds of MB; run it off the IPC
    // thread so a heavy local scan never blocks the webview or delays the other
    // machines' results.
    let submap = tauri::async_runtime::spawn_blocking(move || local_usage_inner(&old, &config_dirs))
        .await
        .map_err(|e| e.to_string())?;
    let stats = merge(&submap);

    save_if_changed(&app, &cache, LOCAL_HOST.to_string(), submap);
    Ok(stats)
}

pub(crate) fn ssh_capture(host: &str, remote_cmd: &str, stdin_data: Option<&str>) -> Result<String, String> {
    Ok(String::from_utf8_lossy(&ssh_capture_bytes(host, remote_cmd, stdin_data)?).into_owned())
}

pub(crate) fn ssh_capture_bytes(host: &str, remote_cmd: &str, stdin_data: Option<&str>) -> Result<Vec<u8>, String> {
    // `-C` compresses the stream.
    let mut cmd = ssh_exec_own_connection(host, remote_cmd, &[&["-C"], SERVER_ALIVE_OPTS.as_slice()].concat());
    if stdin_data.is_some() {
        cmd.stdin(Stdio::piped());
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    if let Some(data) = stdin_data {
        child
            .stdin
            .take()
            .ok_or("no stdin")?
            .write_all(data.as_bytes())
            .map_err(|e| e.to_string())?;
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    check_ssh_output(&out)?;
    Ok(out.stdout)
}

/// One `find` over every projects dir; a missing one only fails `find`'s exit
/// status, which `|| true` swallows.
fn remote_listing_command(dirs: &[String]) -> String {
    format!("find {} -name '*.jsonl' {LISTING_PRINTF} 2>/dev/null || true", dirs.join(" "))
}

/// A profile dir naming the default one (`/home/u/.claude`) can't be told
/// apart before the remote shell expands `~`, so its files list twice; drop
/// the repeats by path.
fn remote_listing(host: &str, config_dirs: &[String]) -> Result<Vec<FileListing>, String> {
    let out = ssh_capture(host, &remote_listing_command(&projects_dirs(config_dirs, remote_projects_dir)), None)?;
    let mut seen = HashSet::new();
    Ok(parse_listing(&out).into_iter().filter(|l| seen.insert(l.path.clone())).collect())
}

/// Newline-join paths for the `while IFS= read -r f` remote script, WITH a
/// trailing newline after the last one. POSIX `read` still captures a final
/// line that has no trailing newline, but returns non-zero at EOF — and
/// `while read` checks that exit status BEFORE running the loop body, so
/// without the trailing newline the LAST path in the list is silently never
/// read at all (`paths.join("\n")` alone reproduces exactly this bug).
fn marker_stdin(paths: &[String]) -> String {
    paths.join("\n") + "\n"
}

/// One `cat <path_expr> 2>/dev/null; printf '\n'` segment for a
/// marker-delimited multi-file remote script (see `FILE_MARKER`). The forced
/// trailing newline guarantees the NEXT marker always starts on a fresh
/// line, regardless of whether `path_expr`'s own content ends in one —
/// `~/.claude.json`, written via a single `serde_json::to_string` call with
/// no final newline, does not. Without this, the last line of one file runs
/// straight into the next marker, hiding it from `split_marked` and
/// corrupting both files' reconstructed content. Shared by `fetch_marked`
/// and the remote credentials read in `commands::rate_limits` so the fix
/// lives in exactly one place.
pub(crate) fn cat_forcing_newline(path_expr: &str) -> String {
    format!("cat {path_expr} 2>/dev/null; printf '\\n'")
}

/// Fetch several remote files in one SSH round trip, keyed by their remote
/// path. For each path on stdin, the remote script emits a marker line then
/// the file's contents; used for transcript scans.
pub(crate) fn fetch_marked(host: &str, paths: &[String]) -> Result<HashMap<String, String>, String> {
    if paths.is_empty() {
        return Ok(HashMap::new());
    }
    // JSON transcript lines start with '{', so the marker never collides.
    // See `cat_forcing_newline` for why the forced trailing newline matters.
    let remote_cmd = format!(
        "while IFS= read -r f; do printf '{m}%s\\n' \"$f\"; {cat}; done",
        m = FILE_MARKER,
        cat = cat_forcing_newline("\"$f\"")
    );
    let stdin = marker_stdin(paths);
    let out = ssh_capture(host, &remote_cmd, Some(&stdin))?;
    Ok(split_marked(&out).into_iter().collect())
}

pub(crate) fn remote_fetch(host: &str, paths: &[String]) -> Result<HashMap<String, Vec<FileDay>>, String> {
    let fetched = fetch_marked(host, paths)?;
    Ok(fetched
        .into_iter()
        .map(|(path, content)| (path, parse_file(std::io::Cursor::new(content))))
        .collect())
}

fn remote_usage_inner(
    host: &str,
    old: &HashMap<String, FileStats>,
    config_dirs: &[String],
) -> Result<HashMap<String, FileStats>, String> {
    let listing = remote_listing(host, config_dirs)?;
    let stale = stale_paths(&listing, old);
    let fresh = remote_fetch(host, &stale)?;
    Ok(rebuild_submap(&listing, old, fresh))
}

#[tauri::command]
pub async fn read_remote_usage(
    host: String,
    app: AppHandle,
    cache: State<'_, UsageCache>,
    config_dirs: Vec<String>,
) -> Result<UsageStats, String> {
    let old = cached_submap(&app, &cache, &host);
    let h = host.clone();
    let submap = tauri::async_runtime::spawn_blocking(move || remote_usage_inner(&h, &old, &config_dirs))
        .await
        .map_err(|e| e.to_string())??;
    let stats = merge(&submap);

    save_if_changed(&app, &cache, host, submap);
    Ok(stats)
}

/// A real-shaped transcript (#538): each assistant message spans several
/// lines that repeat its `usage`, one of them growing `output_tokens` as it
/// streams; plus id-less lines and a trailing sidechain, across two days.
#[cfg(test)]
pub(crate) fn multi_line_transcript() -> String {
    fn assistant(ts: &str, id: Option<&str>, model: &str, sidechain: bool, u: [u64; 4]) -> String {
        let id = id.map(|i| format!(r#""id":"{i}","#)).unwrap_or_default();
        format!(
            r#"{{"type":"assistant","isSidechain":{sidechain},"timestamp":"{ts}","sessionId":"s1","requestId":"req","message":{{{id}"model":"{model}","role":"assistant","content":[{{"type":"text","text":"…"}}],"usage":{{"input_tokens":{},"output_tokens":{},"cache_read_input_tokens":{},"cache_creation_input_tokens":{}}}}}}}"#,
            u[0], u[1], u[2], u[3]
        )
    }
    let d1 = "2026-05-01T12:00:00Z";
    let d2 = "2026-05-03T12:00:00Z";
    let opus = "claude-opus-4-8";
    [
        r#"{"type":"user","timestamp":"2026-05-01T11:59:00Z","sessionId":"s1","message":{"role":"user","content":"go"}}"#.to_string(),
        assistant(d1, Some("msg_A"), opus, false, [10, 1, 100, 20]),
        assistant(d1, Some("msg_A"), opus, false, [10, 1, 100, 20]),
        r#"{"type":"user","timestamp":"2026-05-01T12:00:01Z","sessionId":"s1","message":{"role":"user","content":[{"type":"tool_result"}]}}"#.to_string(),
        assistant(d1, Some("msg_A"), opus, false, [10, 30, 100, 20]),
        assistant(d1, Some("msg_B"), opus, false, [5, 7, 200, 0]),
        assistant(d1, Some("msg_B"), opus, false, [5, 7, 200, 0]),
        assistant(d1, None, opus, false, [1, 1, 0, 0]),
        assistant(d1, None, opus, false, [1, 1, 0, 0]),
        assistant(d2, Some("msg_D"), opus, false, [3, 4, 300, 10]),
        assistant(d2, Some("msg_D"), opus, false, [3, 4, 300, 10]),
        assistant(d2, Some("msg_E"), "claude-sonnet-4-6", false, [2, 2, 400, 0]),
        assistant(d2, Some("msg_E"), "claude-sonnet-4-6", false, [2, 6, 400, 0]),
        assistant(d2, Some("msg_C"), "claude-haiku-4-5", true, [50, 5, 0, 0]),
        assistant(d2, Some("msg_C"), "claude-haiku-4-5", true, [50, 9, 0, 0]),
    ]
    .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn line(ts: &str, model: &str, session: &str, inp: u64, out: u64) -> String {
        format!(
            r#"{{"timestamp":"{ts}","sessionId":"{session}","message":{{"model":"{model}","usage":{{"input_tokens":{inp},"output_tokens":{out},"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}}}}}"#
        )
    }

    fn keyed(ts: &str, id: &str, session: &str, inp: u64, out: u64) -> String {
        format!(
            r#"{{"timestamp":"{ts}","sessionId":"{session}","message":{{"id":"{id}","model":"claude-opus-4-8","usage":{{"input_tokens":{inp},"output_tokens":{out}}}}}}}"#
        )
    }

    fn parse(input: impl AsRef<[u8]>) -> Vec<DayModel> {
        owned_days(&parse_file(Cursor::new(input)), |_| true)
    }

    #[test]
    fn local_date_matches_local_tz_rendering() {
        // The test machine's TZ is unknown, so assert the invariant against the
        // same library rather than a hard-coded date.
        let ts = "2026-05-01T10:00:00Z";
        let expected = DateTime::parse_from_rfc3339(ts)
            .unwrap()
            .with_timezone(&Local)
            .format("%Y-%m-%d")
            .to_string();
        assert_eq!(local_date(ts), expected);
    }

    #[test]
    fn local_date_falls_back_to_utc_slice_when_unparseable() {
        assert_eq!(local_date("garbage-ts-not-rfc3339"), "garbage-ts");
    }

    #[test]
    fn parses_single_message() {
        let ts = "2026-05-01T10:00:00Z";
        let input = line(ts, "claude-opus-4-8", "s1", 100, 50);
        let days = parse(input);
        assert_eq!(days.len(), 1);
        assert_eq!(days[0].date, local_date(ts));
        assert_eq!(days[0].model, "claude-opus-4-8");
        assert_eq!(days[0].totals.input_tokens, 100);
        assert_eq!(days[0].totals.output_tokens, 50);
        assert_eq!(days[0].totals.messages, 1);
        assert_eq!(days[0].session_ids, vec!["s1".to_string()]);
    }

    #[test]
    fn buckets_by_day_and_model_and_unions_sessions() {
        let input = [
            line("2026-05-01T10:00:00Z", "claude-opus-4-8", "s1", 10, 1),
            line("2026-05-01T11:00:00Z", "claude-opus-4-8", "s2", 20, 2),
            line("2026-05-02T10:00:00Z", "claude-sonnet-4-6", "s3", 30, 3),
        ]
        .join("\n");
        let days = parse(input);
        assert_eq!(days.len(), 2);
        let opus = days.iter().find(|d| d.model.contains("opus")).unwrap();
        assert_eq!(opus.totals.input_tokens, 30);
        assert_eq!(opus.totals.messages, 2);
        assert_eq!(opus.session_ids, vec!["s1".to_string(), "s2".to_string()]);
    }

    #[test]
    fn skips_lines_without_usage_and_blanks() {
        let input = [
            r#"{"type":"user","message":{"role":"user","content":"hi"}}"#.to_string(),
            "".to_string(),
            line("2026-05-01T10:00:00Z", "claude-haiku-4-5", "s1", 5, 5),
        ]
        .join("\n");
        let days = parse(input);
        assert_eq!(days.len(), 1);
        assert_eq!(days[0].totals.messages, 1);
    }

    #[test]
    fn counts_each_message_id_once_with_its_last_usage() {
        let days = parse(multi_line_transcript());
        let totals = |date: &str, model: &str| {
            days.iter()
                .find(|d| d.date == local_date(date) && d.model == model)
                .map(|d| d.totals.clone())
                .unwrap()
        };
        let t = |input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, messages| UsageTotals {
            input_tokens,
            output_tokens,
            cache_read_tokens,
            cache_creation_tokens,
            messages,
        };
        assert_eq!(days.len(), 4);
        assert_eq!(totals("2026-05-01T12:00:00Z", "claude-opus-4-8"), t(17, 39, 300, 20, 4));
        assert_eq!(totals("2026-05-03T12:00:00Z", "claude-opus-4-8"), t(3, 4, 300, 10, 1));
        assert_eq!(totals("2026-05-03T12:00:00Z", "claude-sonnet-4-6"), t(2, 6, 400, 0, 1));
        assert_eq!(totals("2026-05-03T12:00:00Z", "claude-haiku-4-5"), t(50, 9, 0, 0, 1));
        assert!(days.iter().all(|d| d.session_ids == vec!["s1".to_string()]));
    }

    #[test]
    fn empty_message_ids_count_individually() {
        let l = r#"{"timestamp":"2026-05-01T12:00:00Z","message":{"id":"","model":"m","usage":{"input_tokens":3}}}"#;
        let days = parse([l, l].join("\n"));
        assert_eq!(days[0].totals.messages, 2);
        assert_eq!(days[0].totals.input_tokens, 6);
    }

    #[test]
    fn a_message_id_spanning_dates_or_models_lands_only_in_its_last_bucket() {
        let l = |ts: &str, model: &str, out: u64| {
            format!(
                r#"{{"timestamp":"{ts}","message":{{"id":"msg_X","model":"{model}","usage":{{"output_tokens":{out}}}}}}}"#
            )
        };
        let input = [
            l("2026-05-01T12:00:00Z", "claude-opus-4-8", 1),
            l("2026-05-03T12:00:00Z", "claude-opus-4-8", 2),
            l("2026-05-03T12:00:00Z", "claude-sonnet-4-6", 5),
        ]
        .join("\n");
        let days = parse(input);
        assert_eq!(days.len(), 1);
        assert_eq!(days[0].date, local_date("2026-05-03T12:00:00Z"));
        assert_eq!(days[0].model, "claude-sonnet-4-6");
        assert_eq!(days[0].totals.output_tokens, 5);
        assert_eq!(days[0].totals.messages, 1);
    }

    #[test]
    fn empty_input_is_empty() {
        let days = parse(String::new());
        assert!(days.is_empty());
    }

    fn fs_with(path_days: Vec<FileDay>, size: u64, mtime: &str) -> FileStats {
        FileStats { size, mtime: mtime.to_string(), days: path_days }
    }

    const TS: &str = "2026-05-01T12:00:00Z";
    const PARENT: &str = "/h/.claude/projects/p/s1.jsonl";
    const SUBAGENT: &str = "/h/.claude/projects/p/s1/subagents/agent-a.jsonl";
    const SUBAGENT_B: &str = "/h/.claude/projects/p/s1/subagents/agent-b.jsonl";

    fn submap(files: &[(&str, &str)]) -> HashMap<String, FileStats> {
        files
            .iter()
            .map(|(path, content)| (path.to_string(), fs_with(parse_file(Cursor::new(*content)), 1, "1")))
            .collect()
    }

    fn file<'a>(stats: &'a UsageStats, session_id: &str) -> &'a FileUsage {
        stats.files.iter().find(|f| f.session_id.as_deref() == Some(session_id)).unwrap()
    }

    fn row<'a>(stats: &'a UsageStats, session_id: &str) -> &'a [DayModel] {
        &file(stats, session_id).days
    }

    fn parent_v1() -> String {
        [keyed(TS, "msg_A", "s1", 10, 5), keyed(TS, "msg_B", "s1", 20, 5)].join("\n")
    }

    fn subagent() -> String {
        [keyed(TS, "msg_B", "s1", 20, 5), keyed(TS, "msg_C", "s1", 30, 5)].join("\n")
    }

    #[test]
    fn parse_listing_reads_tab_rows() {
        let out = "/a/b.jsonl\t123\t1717320000.5\n/c/d.jsonl\t9\t1717320001.0\n";
        let l = parse_listing(out);
        assert_eq!(l.len(), 2);
        assert_eq!(l[0], FileListing { path: "/a/b.jsonl".into(), size: 123, mtime: "1717320000.5".into() });
    }

    #[test]
    fn split_marked_separates_files() {
        let stream = format!(
            "{m}/a.jsonl\n{l1}\n{m}/b.jsonl\n{l2}\n",
            m = FILE_MARKER,
            l1 = line("2026-05-01T10:00:00Z", "claude-opus-4-8", "s1", 1, 1),
            l2 = line("2026-05-01T10:00:00Z", "claude-sonnet-4-6", "s2", 2, 2),
        );
        let chunks = split_marked(&stream);
        assert_eq!(chunks.len(), 2);
        assert_eq!(chunks[0].0, "/a.jsonl");
        assert_eq!(parse_file(std::io::Cursor::new(&chunks[0].1)).len(), 1);
    }

    // Regression: a file with no trailing newline of its own (common for
    // single-shot `serde_json::to_string` writes, e.g. Claude Code's own
    // `~/.claude.json`) must not let the next marker run into its last line.
    // `fetch_marked`'s remote script forces a `printf '\n'` after every `cat`
    // specifically so this can't happen — these two tests pin the invariant
    // at the `split_marked` level, independent of the remote shell script.
    #[test]
    fn split_marked_swallows_next_marker_without_a_separating_newline() {
        let broken = format!("{m}a\nno-trailing-newline{m}b\nsecond\n", m = FILE_MARKER);
        let chunks = split_marked(&broken);
        assert_eq!(chunks.len(), 1, "the second marker was folded into the first file's content");
    }

    #[test]
    fn split_marked_separates_correctly_once_a_newline_is_forced_before_the_next_marker() {
        let fixed = format!("{m}a\nno-trailing-newline\n{m}b\nsecond\n", m = FILE_MARKER);
        let chunks: HashMap<String, String> = split_marked(&fixed).into_iter().collect();
        assert_eq!(chunks.get("a").map(|s| s.trim()), Some("no-trailing-newline"));
        assert_eq!(chunks.get("b").map(|s| s.trim()), Some("second"));
    }

    // Regression: found live — `paths.join("\n")` alone drops the LAST path
    // in any multi-file fetch, because a `while IFS= read -r f` loop's final
    // iteration never runs when the last stdin line has no trailing newline
    // (POSIX `read` returns non-zero at EOF, and `while` checks that status
    // before running the body). This silently dropped `oauth-account.json`
    // (always the last of the two paths per account) from every remote
    // account listing.
    #[test]
    fn marker_stdin_always_ends_with_a_newline() {
        assert!(marker_stdin(&["a".to_string()]).ends_with('\n'));
        assert!(marker_stdin(&["a".to_string(), "b".to_string()]).ends_with('\n'));
    }

    #[test]
    fn marker_stdin_preserves_every_path_including_the_last() {
        let stdin = marker_stdin(&["a".to_string(), "b".to_string()]);
        let lines: Vec<&str> = stdin.lines().collect();
        assert_eq!(lines, vec!["a", "b"], "the last path must survive as its own line");
    }

    #[test]
    fn cat_forcing_newline_always_forces_a_trailing_newline_printf() {
        let seg = cat_forcing_newline("~/.claude.json");
        assert_eq!(seg, "cat ~/.claude.json 2>/dev/null; printf '\\n'");
    }

    #[test]
    fn stale_paths_flags_new_and_changed() {
        let mut cache = HashMap::new();
        cache.insert("/keep.jsonl".to_string(), fs_with(vec![], 10, "100"));
        cache.insert("/changed.jsonl".to_string(), fs_with(vec![], 10, "100"));
        let listing = vec![
            FileListing { path: "/keep.jsonl".into(), size: 10, mtime: "100".into() },
            FileListing { path: "/changed.jsonl".into(), size: 11, mtime: "100".into() },
            FileListing { path: "/new.jsonl".into(), size: 1, mtime: "1".into() },
        ];
        let mut stale = stale_paths(&listing, &cache);
        stale.sort();
        assert_eq!(stale, vec!["/changed.jsonl".to_string(), "/new.jsonl".to_string()]);
    }

    #[test]
    fn merge_sums_across_files_and_unions_sessions() {
        let merged = merge(&submap(&[
            ("/a/s1.jsonl", &line(TS, "claude-opus-4-8", "s1", 10, 1)),
            ("/a/s2.jsonl", &line(TS, "claude-opus-4-8", "s2", 10, 1)),
        ]));
        assert_eq!(merged.days.len(), 1);
        assert_eq!(merged.days[0].totals.input_tokens, 20);
        assert_eq!(merged.days[0].totals.messages, 2);
        assert_eq!(merged.days[0].session_ids, vec!["s1".to_string(), "s2".to_string()]);
    }

    #[test]
    fn merge_folds_subagents_into_their_session_row_counting_shared_messages_once() {
        let other = "/h/.claude/projects/p/s2.jsonl";
        let merged = merge(&submap(&[
            (PARENT, &parent_v1()),
            (SUBAGENT, &subagent()),
            (SUBAGENT_B, &keyed(TS, "msg_D", "s1", 40, 5)),
            (other, &keyed(TS, "msg_Z", "s2", 1, 1)),
        ]));
        assert_eq!(merged.files.len(), 2);
        let s1 = file(&merged, "s1");
        assert_eq!(s1.days.len(), 1);
        assert_eq!(s1.days[0].totals.input_tokens, 100);
        assert_eq!(s1.days[0].totals.messages, 4);
        assert_eq!(s1.days[0].session_ids, vec!["s1".to_string()]);
        let mut shares: Vec<u64> = s1.subagents.iter().map(|d| d[0].totals.input_tokens).collect();
        shares.sort();
        assert_eq!(shares, vec![30, 40]);
        assert!(file(&merged, "s2").subagents.is_empty());
        assert_eq!(merged.days[0].totals.input_tokens, 101);
        assert_eq!(merged.days[0].totals.messages, 5);
    }

    #[test]
    fn merge_counts_a_message_shared_by_parent_and_subagent_once_for_the_parent() {
        let merged = merge(&submap(&[(PARENT, &parent_v1()), (SUBAGENT, &subagent())]));
        assert_eq!(merged.days.len(), 1);
        assert_eq!(merged.days[0].totals.input_tokens, 60);
        assert_eq!(merged.days[0].totals.output_tokens, 15);
        assert_eq!(merged.days[0].totals.messages, 3);
        let sub = &file(&merged, "s1").subagents;
        assert_eq!(sub.len(), 1);
        assert_eq!((sub[0][0].totals.input_tokens, sub[0][0].totals.messages), (30, 1));
    }

    #[test]
    fn merge_keeps_the_parent_as_owner_even_when_a_subagent_copy_has_more_output() {
        let parent = parent_v1();
        let subagent = keyed(TS, "msg_B", "s1", 20, 99);
        let merged = merge(&submap(&[(PARENT, &parent), (SUBAGENT, &subagent)]));
        assert_eq!(row(&merged, "s1"), parse(&parent).as_slice());
        assert_eq!(row(&merged, "s1")[0].totals.output_tokens, 10);
        assert!(file(&merged, "s1").subagents.is_empty());
        assert_eq!(merged.days[0].totals.messages, 2);
        assert_eq!(merged.days[0].totals.output_tokens, 10);
    }

    #[test]
    fn merge_drops_a_subagent_whose_messages_all_belong_elsewhere() {
        let merged = merge(&submap(&[(PARENT, &parent_v1()), (SUBAGENT, &keyed(TS, "msg_A", "s1", 10, 5))]));
        assert!(file(&merged, "s1").subagents.is_empty());
        assert_eq!(merged.days[0].totals.messages, 2);
    }

    #[test]
    fn merge_credits_an_orphan_subagent_to_the_session_folder_it_lives_in() {
        let merged = merge(&submap(&[(SUBAGENT, &subagent())]));
        assert_eq!(merged.files.len(), 1);
        let s1 = file(&merged, "s1");
        assert_eq!(s1.days[0].totals.input_tokens, 50);
        assert_eq!(s1.subagents.len(), 1);
    }

    #[test]
    fn merge_credits_sibling_subagents_copy_with_most_output_then_first_path() {
        let truncated =
            merge(&submap(&[(SUBAGENT, &keyed(TS, "msg_X", "s1", 7, 3)), (SUBAGENT_B, &keyed(TS, "msg_X", "s1", 7, 9))]));
        assert_eq!(truncated.days[0].totals.output_tokens, 9);
        assert_eq!(truncated.days[0].totals.messages, 1);
        assert_eq!(file(&truncated, "s1").subagents.len(), 1);

        let tied =
            merge(&submap(&[(SUBAGENT_B, &keyed(TS, "msg_X", "s1", 7, 3)), (SUBAGENT, &keyed(TS, "msg_X", "s1", 7, 3))]));
        assert_eq!(tied.days[0].totals.messages, 1);
        assert_eq!(file(&tied, "s1").subagents.len(), 1);
    }

    #[test]
    fn session_days_match_the_ledger_row_of_a_session_with_subagents() {
        let sub_b = keyed(TS, "msg_D", "s1", 40, 5);
        let host = submap(&[(PARENT, &parent_v1()), (SUBAGENT, &subagent()), (SUBAGENT_B, &sub_b)]);
        let files: Vec<Transcript> = host.iter().map(|(p, s)| Transcript::at(p, &s.days)).collect();
        assert_eq!(session_days(&files), row(&merge(&host), "s1"));
    }

    #[test]
    fn with_fresh_files_fetches_only_stale_paths_and_updates_the_cache() {
        let cache = UsageCache::default();
        let listing = |b_size| {
            vec![
                FileListing { path: SUBAGENT.into(), size: 1, mtime: "1".into() },
                FileListing { path: SUBAGENT_B.into(), size: b_size, mtime: "1".into() },
            ]
        };
        let parsed = |c: &str| parse_file(Cursor::new(c.to_string()));
        let sizes = |files: &[(&str, &FileStats)]| files.iter().map(|(_, s)| s.size).sum::<u64>();

        let mut asked = Vec::new();
        let total = with_fresh_files(
            &cache,
            "vps",
            &listing(1),
            |paths| {
                asked.push(paths.len());
                Ok(paths.iter().map(|p| (p.clone(), parsed(&subagent()))).collect())
            },
            sizes,
        )
        .unwrap();
        assert_eq!((asked, total), (vec![2], 2));

        let total = with_fresh_files(&cache, "vps", &listing(1), |_| unreachable!(), sizes).unwrap();
        assert_eq!(total, 2);

        let total = with_fresh_files(
            &cache,
            "vps",
            &listing(3),
            |paths| {
                assert_eq!(paths, [SUBAGENT_B.to_string()]);
                Ok(HashMap::from([(SUBAGENT_B.to_string(), parsed(&subagent()))]))
            },
            sizes,
        )
        .unwrap();
        assert_eq!(total, 4);
        assert_eq!(cache.files.lock().unwrap()["vps"][SUBAGENT_B].size, 3);
    }

    #[test]
    fn with_fresh_files_surfaces_a_fetch_error() {
        let listing = vec![FileListing { path: SUBAGENT.into(), size: 1, mtime: "1".into() }];
        let err = with_fresh_files(&UsageCache::default(), "vps", &listing, |_| Err("ssh down".into()), |_| ());
        assert_eq!(err, Err("ssh down".to_string()));
    }

    #[test]
    fn merge_counts_lines_without_an_id_in_every_file() {
        let l = line(TS, "claude-opus-4-8", "s1", 4, 1);
        let merged = merge(&submap(&[(PARENT, &l), (SUBAGENT, &l)]));
        assert_eq!(merged.days[0].totals.messages, 2);
        assert_eq!(merged.days[0].totals.input_tokens, 8);
    }

    #[test]
    fn refresh_reparses_only_the_changed_file_and_still_dedupes() {
        let listing = |parent_size| {
            vec![
                FileListing { path: PARENT.into(), size: parent_size, mtime: "1".into() },
                FileListing { path: SUBAGENT.into(), size: 9, mtime: "1".into() },
            ]
        };
        let first = HashMap::from([
            (PARENT.to_string(), parse_file(Cursor::new(parent_v1()))),
            (SUBAGENT.to_string(), parse_file(Cursor::new(subagent()))),
        ]);
        let old = rebuild_submap(&listing(5), &HashMap::new(), first);

        let parent_v2 = [parent_v1(), keyed(TS, "msg_D", "s1", 40, 5)].join("\n");
        assert_eq!(stale_paths(&listing(6), &old), vec![PARENT.to_string()]);
        let fresh = HashMap::from([(PARENT.to_string(), parse_file(Cursor::new(parent_v2)))]);
        let next = rebuild_submap(&listing(6), &old, fresh);

        assert_eq!(next[SUBAGENT], old[SUBAGENT]);
        let merged = merge(&next);
        assert_eq!(merged.days[0].totals.input_tokens, 100);
        assert_eq!(merged.days[0].totals.messages, 4);
    }

    #[test]
    fn cache_round_trips_message_ids_and_merges_identically() {
        let dir = std::env::temp_dir().join(format!("atelier-usage-roundtrip-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("usage-cache-v3.json");
        let local = submap(&[(PARENT, &parent_v1()), (SUBAGENT, &subagent())]);
        let mut guard = HashMap::new();
        assert!(save_if_changed_at(&path, &mut guard, &AtomicBool::new(false), LOCAL_HOST.to_string(), local.clone()));

        let disk: HashMap<String, HashMap<String, FileStats>> =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(disk[LOCAL_HOST], local);
        assert_eq!(merge(&disk[LOCAL_HOST]).days, merge(&local).days);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn subagent_transcripts_are_recognised_by_their_folder() {
        assert!(is_subagent_transcript(SUBAGENT));
        assert!(!is_subagent_transcript(PARENT));
        assert!(!is_subagent_transcript("/h/.claude/projects/subagents.jsonl"));
    }

    #[cfg(windows)]
    #[test]
    fn subagent_transcripts_are_recognised_with_windows_separators() {
        assert!(is_subagent_transcript("C:\\Users\\x\\.claude\\projects\\p\\s1\\subagents\\agent-a.jsonl"));
        assert!(!is_subagent_transcript("C:\\Users\\x\\.claude\\projects\\p\\s1.jsonl"));
    }

    #[test]
    fn session_id_from_path_strips_jsonl_suffix() {
        assert_eq!(
            session_id_from_path("/home/x/.claude/projects/proj/abc-123.jsonl"),
            Some("abc-123".to_string())
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn session_id_from_path_handles_windows_separators() {
        assert_eq!(
            session_id_from_path("C:\\Users\\x\\.claude\\projects\\proj\\abc-123.jsonl"),
            Some("abc-123".to_string())
        );
    }

    #[test]
    fn session_id_from_path_uses_the_session_folder_for_a_subagent() {
        assert_eq!(session_id_from_path(SUBAGENT), Some("s1".to_string()));
    }

    #[cfg(windows)]
    #[test]
    fn session_id_from_path_uses_the_session_folder_with_windows_separators() {
        assert_eq!(
            session_id_from_path("C:\\Users\\x\\.claude\\projects\\p\\s1\\subagents\\agent-a.jsonl"),
            Some("s1".to_string())
        );
    }

    #[test]
    fn session_id_from_path_none_for_empty() {
        assert_eq!(session_id_from_path(""), None);
    }

    // `save_if_changed` needs an `AppHandle` to call `save_disk`, which unit
    // tests can't construct without standing up a Tauri app; these pin the
    // `HashMap` equality semantics it gates the write on instead.
    #[test]
    fn identical_submaps_compare_equal_so_a_rewrite_is_skippable() {
        let mut guard: HashMap<String, HashMap<String, FileStats>> = HashMap::new();
        let submap = HashMap::from([("a".to_string(), fs_with(vec![], 1, "1"))]);
        guard.insert(LOCAL_HOST.to_string(), submap.clone());
        assert_eq!(guard.get(LOCAL_HOST), Some(&submap));
    }

    #[test]
    fn a_changed_submap_compares_unequal_so_a_rewrite_fires() {
        let mut guard: HashMap<String, HashMap<String, FileStats>> = HashMap::new();
        guard.insert(LOCAL_HOST.to_string(), HashMap::from([("a".to_string(), fs_with(vec![], 1, "1"))]));
        let new_submap = HashMap::from([("a".to_string(), fs_with(vec![], 2, "2"))]);
        assert_ne!(guard.get(LOCAL_HOST), Some(&new_submap));
    }

    // Exercises the compare-then-write branch directly against a scratch file
    // (the `AppHandle`-free core `save_if_changed` delegates to), pinning the
    // actual behaviour the redundant-write fix introduced.
    #[test]
    fn save_if_changed_at_creates_then_skips_then_rewrites() {
        let dir = std::env::temp_dir().join(format!("atelier-usage-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("usage-cache-v3.json");
        let _ = std::fs::remove_file(&path);

        let read_disk = |p: &std::path::Path| -> HashMap<String, HashMap<String, FileStats>> {
            serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
        };

        let mut guard: HashMap<String, HashMap<String, FileStats>> = HashMap::new();
        let submap = HashMap::from([("a".to_string(), fs_with(vec![], 1, "1"))]);

        let unsaved = AtomicBool::new(false);
        // No file yet → writes and creates it with the right content.
        assert!(save_if_changed_at(&path, &mut guard, &unsaved, LOCAL_HOST.to_string(), submap.clone()));
        assert!(path.exists());
        assert_eq!(read_disk(&path).get(LOCAL_HOST), Some(&submap));

        // Same content again → no rewrite (return false, mtime unchanged).
        let mtime_before = std::fs::metadata(&path).unwrap().modified().unwrap();
        assert!(!save_if_changed_at(&path, &mut guard, &unsaved, LOCAL_HOST.to_string(), submap.clone()));
        let mtime_after = std::fs::metadata(&path).unwrap().modified().unwrap();
        assert_eq!(mtime_before, mtime_after, "identical content must not rewrite the file");

        // Different content → rewrites, disk reflects the new value.
        let changed = HashMap::from([("a".to_string(), fs_with(vec![], 2, "2"))]);
        assert!(save_if_changed_at(&path, &mut guard, &unsaved, LOCAL_HOST.to_string(), changed.clone()));
        assert_eq!(read_disk(&path).get(LOCAL_HOST), Some(&changed));

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn a_ledger_save_after_a_chip_read_writes_the_chip_entries() {
        let dir = std::env::temp_dir().join(format!("atelier-usage-chip-save-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("usage-cache-v3.json");
        let cache = UsageCache::default();
        let listing = vec![FileListing { path: SUBAGENT.into(), size: 1, mtime: "1".into() }];
        with_fresh_files(
            &cache,
            LOCAL_HOST,
            &listing,
            |paths| Ok(paths.iter().map(|p| (p.clone(), parse_file(Cursor::new(subagent())))).collect()),
            |_| (),
        )
        .unwrap();

        let ledger = cache.files.lock().unwrap()[LOCAL_HOST].clone();
        let mut guard = cache.files.lock().unwrap();
        assert!(save_if_changed_at(&path, &mut guard, &cache.unsaved, LOCAL_HOST.to_string(), ledger.clone()));
        let disk: HashMap<String, HashMap<String, FileStats>> =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert!(disk[LOCAL_HOST].contains_key(SUBAGENT));
        assert!(!save_if_changed_at(&path, &mut guard, &cache.unsaved, LOCAL_HOST.to_string(), ledger));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn remote_listing_command_uses_the_shared_listing_format() {
        assert_eq!(LISTING_PRINTF, "-printf '%p\\t%s\\t%T@\\n'");
        let row = format!("{}\t12\t1700000000.5\n", SUBAGENT);
        assert_eq!(parse_listing(&row)[0].size, 12);
    }

    #[test]
    fn projects_dirs_add_each_distinct_profile_after_the_default() {
        let dirs = |c: &[&str]| -> Vec<String> {
            projects_dirs(&c.iter().map(|s| s.to_string()).collect::<Vec<_>>(), remote_projects_dir)
        };
        assert_eq!(dirs(&[]), vec!["~/.claude/projects"]);
        assert_eq!(
            dirs(&["/home/u/work", " ", "/home/u/work", "/home/u/perso"]),
            vec!["~/.claude/projects", "'/home/u/work'/projects", "'/home/u/perso'/projects"]
        );
    }

    #[test]
    fn local_projects_dirs_skip_a_profile_equal_to_the_default() {
        let default_home = local_projects_dir(None).parent().unwrap().to_string_lossy().into_owned();
        assert_eq!(projects_dirs(&[default_home], local_projects_dir), vec![local_projects_dir(None)]);
    }

    #[test]
    fn remote_listing_command_finds_across_every_projects_dir_at_once() {
        assert_eq!(
            remote_listing_command(&["~/.claude/projects".into(), "'/home/u/w'/projects".into()]),
            format!("find ~/.claude/projects '/home/u/w'/projects -name '*.jsonl' {LISTING_PRINTF} 2>/dev/null || true")
        );
    }

    #[test]
    fn local_listing_walks_every_projects_dir() {
        let root = std::env::temp_dir().join(format!("atelier-usage-dirs-{}", std::process::id()));
        let (a, b) = (root.join("a").join("p"), root.join("b").join("p").join("s1").join("subagents"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        std::fs::write(a.join("s1.jsonl"), "{}").unwrap();
        std::fs::write(b.join("agent-a.jsonl"), "{}").unwrap();
        std::fs::write(b.join("notes.txt"), "x").unwrap();

        let mut names: Vec<String> = local_listing(vec![root.join("a"), root.join("b"), root.join("missing")])
            .into_iter()
            .map(|l| std::path::Path::new(&l.path).file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, vec!["agent-a.jsonl", "s1.jsonl"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn merge_maps_each_file_to_its_session_id() {
        let merged = merge(&submap(&[("/a/s1.jsonl", &line(TS, "claude-opus-4-8", "s1", 5, 0))]));
        assert_eq!(merged.files.len(), 1);
        assert_eq!(merged.files[0].session_id.as_deref(), Some("s1"));
        assert_eq!(merged.files[0].days.len(), 1);
    }
}
