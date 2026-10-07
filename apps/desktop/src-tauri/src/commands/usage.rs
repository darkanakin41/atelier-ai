use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufRead, Write};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use super::ssh::{check_ssh_output, ssh_exec_opts};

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

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileStats {
    pub size: u64,
    pub mtime: String,
    pub days: Vec<DayModel>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageStats {
    pub days: Vec<DayModel>,
    /// Per-transcript-file usage, for attributing a session's tokens to
    /// whichever Claude account was active when that session was launched
    /// (`session_id` is the file's stem, which matches the session UUID
    /// Atelier assigns via `--session-id`/`--resume`).
    pub files: Vec<FileUsage>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileUsage {
    pub session_id: Option<String>,
    pub days: Vec<DayModel>,
}

/// Derive a transcript's session id from its file path (the `<uuid>` in
/// `<uuid>.jsonl`), independent of the OS path separator.
fn session_id_from_path(path: &str) -> Option<String> {
    std::path::Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
}

fn to_file_usage(submap: &HashMap<String, FileStats>) -> Vec<FileUsage> {
    submap
        .iter()
        .map(|(path, stats)| FileUsage { session_id: session_id_from_path(path), days: stats.days.clone() })
        .collect()
}

/// Fold a `HashMap<(date,model)>` accumulator into a sorted `Vec<DayModel>`.
fn finish(map: HashMap<(String, String), (UsageTotals, HashSet<String>)>) -> Vec<DayModel> {
    let mut days: Vec<DayModel> = map
        .into_iter()
        .map(|((date, model), (totals, ids))| {
            let mut session_ids: Vec<String> = ids.into_iter().collect();
            session_ids.sort();
            DayModel { date, model, totals, session_ids }
        })
        .collect();
    days.sort_by(|a, b| (&a.date, &a.model).cmp(&(&b.date, &b.model)));
    days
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
#[derive(Default)]
pub(crate) struct DayBuckets(HashMap<(String, String), (UsageTotals, HashSet<String>)>);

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
        let date = local_date(ts);
        let model = v["message"]["model"].as_str().unwrap_or("unknown").to_string();
        let session = v["sessionId"].as_str().unwrap_or("").to_string();

        let entry = self.0.entry((date, model)).or_default();
        let t = &mut entry.0;
        t.input_tokens += usage["input_tokens"].as_u64().unwrap_or(0);
        t.output_tokens += usage["output_tokens"].as_u64().unwrap_or(0);
        t.cache_read_tokens += usage["cache_read_input_tokens"].as_u64().unwrap_or(0);
        t.cache_creation_tokens += usage["cache_creation_input_tokens"].as_u64().unwrap_or(0);
        t.messages += 1;
        if !session.is_empty() {
            entry.1.insert(session);
        }
    }

    pub(crate) fn finish(self) -> Vec<DayModel> {
        finish(self.0)
    }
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
pub fn parse_file<R: BufRead>(reader: R) -> Vec<DayModel> {
    let mut buckets = DayBuckets::default();
    for_each_json_line(reader, |v| buckets.visit(v));
    buckets.finish()
}

/// One row of the remote `find -printf "%p\t%s\t%T@\n"` listing.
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

/// Merge cached per-file stats into one sorted `UsageStats`.
pub fn merge(files: &[FileStats]) -> UsageStats {
    let mut map: HashMap<(String, String), (UsageTotals, HashSet<String>)> = HashMap::new();
    for f in files {
        for d in &f.days {
            let entry = map.entry((d.date.clone(), d.model.clone())).or_default();
            entry.0.input_tokens += d.totals.input_tokens;
            entry.0.output_tokens += d.totals.output_tokens;
            entry.0.cache_read_tokens += d.totals.cache_read_tokens;
            entry.0.cache_creation_tokens += d.totals.cache_creation_tokens;
            entry.0.messages += d.totals.messages;
            for s in &d.session_ids {
                entry.1.insert(s.clone());
            }
        }
    }
    UsageStats { days: finish(map), files: Vec::new() }
}

/// host ("local" or ssh alias) -> file path -> cached stats.
#[derive(Default)]
pub struct UsageCache(pub Mutex<HashMap<String, HashMap<String, FileStats>>>);

fn cache_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    let _ = fs::create_dir_all(&dir);
    Some(dir.join("usage-cache.json"))
}

fn load_disk(app: &AppHandle) -> HashMap<String, HashMap<String, FileStats>> {
    cache_file(app)
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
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
    fresh: HashMap<String, Vec<DayModel>>, // path -> parsed days for stale files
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

pub(crate) fn local_projects_dir() -> std::path::PathBuf {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    std::path::Path::new(&home).join(".claude").join("projects")
}

pub(crate) fn mtime_nanos(m: &fs::Metadata) -> String {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos().to_string())
        .unwrap_or_default()
}

fn local_listing() -> Vec<FileListing> {
    let mut out = Vec::new();
    let root = local_projects_dir();
    let mut stack = vec![root];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else if p.extension().is_some_and(|x| x == "jsonl") {
                let Ok(m) = e.metadata() else { continue };
                out.push(FileListing { path: p.to_string_lossy().into_owned(), size: m.len(), mtime: mtime_nanos(&m) });
            }
        }
    }
    out
}

fn local_usage_inner(old: &HashMap<String, FileStats>) -> HashMap<String, FileStats> {
    let listing = local_listing();
    let stale = stale_paths(&listing, old);
    let mut fresh: HashMap<String, Vec<DayModel>> = HashMap::new();
    for path in stale {
        if let Ok(f) = fs::File::open(&path) {
            fresh.insert(path, parse_file(std::io::BufReader::new(f)));
        }
    }
    rebuild_submap(&listing, old, fresh)
}

/// Insert `submap` under `host` and persist to disk only if that host's
/// entry actually changed — a bare "show me usage" call shouldn't rewrite the
/// whole cache file when nothing on disk changed since the last read.
fn save_if_changed_at(
    path: &std::path::Path,
    guard: &mut HashMap<String, HashMap<String, FileStats>>,
    host: String,
    submap: HashMap<String, FileStats>,
) -> bool {
    if guard.get(&host) != Some(&submap) {
        guard.insert(host, submap);
        save_disk_at(path, guard);
        true
    } else {
        false
    }
}

fn save_if_changed(
    app: &AppHandle,
    guard: &mut HashMap<String, HashMap<String, FileStats>>,
    host: String,
    submap: HashMap<String, FileStats>,
) {
    if let Some(p) = cache_file(app) {
        save_if_changed_at(&p, guard, host, submap);
    }
}

#[tauri::command]
pub async fn read_local_usage(
    app: AppHandle,
    cache: State<'_, UsageCache>,
) -> Result<UsageStats, String> {
    // One disk read shared by the "old" snapshot below and the in-memory cache
    // seed, instead of parsing usage-cache.json twice per call.
    let mut disk = load_disk(&app);
    let old = disk.get("local").cloned().unwrap_or_default();
    // Parsing ~/.claude/projects can be hundreds of MB; run it off the IPC
    // thread so a heavy local scan never blocks the webview or delays the other
    // machines' results.
    let submap = tauri::async_runtime::spawn_blocking(move || local_usage_inner(&old))
        .await
        .map_err(|e| e.to_string())?;
    let mut stats = merge(&submap.values().cloned().collect::<Vec<_>>());
    stats.files = to_file_usage(&submap);

    let mut guard = cache.0.lock().unwrap_or_else(|e| e.into_inner());
    if guard.is_empty() {
        *guard = std::mem::take(&mut disk);
    }
    save_if_changed(&app, &mut guard, "local".to_string(), submap);
    Ok(stats)
}

pub(crate) fn ssh_capture(host: &str, remote_cmd: &str, stdin_data: Option<&str>) -> Result<String, String> {
    // `-C` compresses the stream; ServerAlive* aborts if the server stops
    // responding after connecting (wedged sshd, tarpit) so a host can't hang the
    // fetch past ~10s.
    let mut cmd = ssh_exec_opts(
        host,
        remote_cmd,
        &["-C", "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=2"],
    );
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
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn remote_listing(host: &str) -> Result<Vec<FileListing>, String> {
    let out = ssh_capture(
        host,
        "find ~/.claude/projects -name '*.jsonl' -printf '%p\\t%s\\t%T@\\n' 2>/dev/null || true",
        None,
    )?;
    Ok(parse_listing(&out))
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
/// corrupting both files' reconstructed content. Shared by every
/// marker-delimited script (`fetch_marked` here, and the account
/// snapshot/activate scripts in `commands::claude_accounts`) so the fix
/// lives in exactly one place.
pub(crate) fn cat_forcing_newline(path_expr: &str) -> String {
    format!("cat {path_expr} 2>/dev/null; printf '\\n'")
}

/// Fetch several remote files in one SSH round trip, keyed by their remote
/// path. For each path on stdin, the remote script emits a marker line then
/// the file's contents; used both for transcript scans and for reading a
/// managed Claude account's small identity files in one hop.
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

fn remote_fetch(host: &str, paths: &[String]) -> Result<HashMap<String, Vec<DayModel>>, String> {
    let fetched = fetch_marked(host, paths)?;
    Ok(fetched
        .into_iter()
        .map(|(path, content)| (path, parse_file(std::io::Cursor::new(content))))
        .collect())
}

fn remote_usage_inner(host: &str, old: &HashMap<String, FileStats>) -> Result<HashMap<String, FileStats>, String> {
    let listing = remote_listing(host)?;
    let stale = stale_paths(&listing, old);
    let fresh = remote_fetch(host, &stale)?;
    Ok(rebuild_submap(&listing, old, fresh))
}

#[tauri::command]
pub async fn read_remote_usage(
    host: String,
    app: AppHandle,
    cache: State<'_, UsageCache>,
) -> Result<UsageStats, String> {
    // One disk read shared by the "old" snapshot below and the in-memory cache
    // seed, instead of parsing usage-cache.json twice per call.
    let mut disk = load_disk(&app);
    let old = disk.get(&host).cloned().unwrap_or_default();
    let h = host.clone();
    let submap = tauri::async_runtime::spawn_blocking(move || remote_usage_inner(&h, &old))
        .await
        .map_err(|e| e.to_string())??;
    let mut stats = merge(&submap.values().cloned().collect::<Vec<_>>());
    stats.files = to_file_usage(&submap);

    // Re-load under the in-memory lock so concurrent hosts don't clobber each other.
    let mut guard = cache.0.lock().unwrap_or_else(|e| e.into_inner());
    if guard.is_empty() {
        *guard = std::mem::take(&mut disk);
    }
    save_if_changed(&app, &mut guard, host, submap);
    Ok(stats)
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
        let days = parse_file(Cursor::new(input));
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
        let days = parse_file(Cursor::new(input));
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
        let days = parse_file(Cursor::new(input));
        assert_eq!(days.len(), 1);
        assert_eq!(days[0].totals.messages, 1);
    }

    #[test]
    fn empty_input_is_empty() {
        let days = parse_file(Cursor::new(String::new()));
        assert!(days.is_empty());
    }

    fn fs_with(path_days: Vec<DayModel>, size: u64, mtime: &str) -> FileStats {
        FileStats { size, mtime: mtime.to_string(), days: path_days }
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
        let d = |sid: &str| DayModel {
            date: "2026-05-01".into(),
            model: "claude-opus-4-8".into(),
            totals: UsageTotals { input_tokens: 10, messages: 1, ..Default::default() },
            session_ids: vec![sid.into()],
        };
        let files = vec![fs_with(vec![d("s1")], 1, "1"), fs_with(vec![d("s2")], 1, "1")];
        let merged = merge(&files);
        assert_eq!(merged.days.len(), 1);
        assert_eq!(merged.days[0].totals.input_tokens, 20);
        assert_eq!(merged.days[0].totals.messages, 2);
        assert_eq!(merged.days[0].session_ids, vec!["s1".to_string(), "s2".to_string()]);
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
        guard.insert("local".to_string(), submap.clone());
        assert_eq!(guard.get("local"), Some(&submap));
    }

    #[test]
    fn a_changed_submap_compares_unequal_so_a_rewrite_fires() {
        let mut guard: HashMap<String, HashMap<String, FileStats>> = HashMap::new();
        guard.insert("local".to_string(), HashMap::from([("a".to_string(), fs_with(vec![], 1, "1"))]));
        let new_submap = HashMap::from([("a".to_string(), fs_with(vec![], 2, "2"))]);
        assert_ne!(guard.get("local"), Some(&new_submap));
    }

    // Exercises the compare-then-write branch directly against a scratch file
    // (the `AppHandle`-free core `save_if_changed` delegates to), pinning the
    // actual behaviour the redundant-write fix introduced.
    #[test]
    fn save_if_changed_at_creates_then_skips_then_rewrites() {
        let dir = std::env::temp_dir().join(format!("atelier-usage-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("usage-cache.json");
        let _ = std::fs::remove_file(&path);

        let read_disk = |p: &std::path::Path| -> HashMap<String, HashMap<String, FileStats>> {
            serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
        };

        let mut guard: HashMap<String, HashMap<String, FileStats>> = HashMap::new();
        let submap = HashMap::from([("a".to_string(), fs_with(vec![], 1, "1"))]);

        // No file yet → writes and creates it with the right content.
        assert!(save_if_changed_at(&path, &mut guard, "local".to_string(), submap.clone()));
        assert!(path.exists());
        assert_eq!(read_disk(&path).get("local"), Some(&submap));

        // Same content again → no rewrite (return false, mtime unchanged).
        let mtime_before = std::fs::metadata(&path).unwrap().modified().unwrap();
        assert!(!save_if_changed_at(&path, &mut guard, "local".to_string(), submap.clone()));
        let mtime_after = std::fs::metadata(&path).unwrap().modified().unwrap();
        assert_eq!(mtime_before, mtime_after, "identical content must not rewrite the file");

        // Different content → rewrites, disk reflects the new value.
        let changed = HashMap::from([("a".to_string(), fs_with(vec![], 2, "2"))]);
        assert!(save_if_changed_at(&path, &mut guard, "local".to_string(), changed.clone()));
        assert_eq!(read_disk(&path).get("local"), Some(&changed));

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn to_file_usage_maps_each_file_to_its_session_id() {
        let mut submap = HashMap::new();
        submap.insert(
            "/a/s1.jsonl".to_string(),
            fs_with(vec![DayModel {
                date: "2026-05-01".into(),
                model: "claude-opus-4-8".into(),
                totals: UsageTotals { input_tokens: 5, ..Default::default() },
                session_ids: vec!["s1".into()],
            }], 1, "1"),
        );
        let files = to_file_usage(&submap);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].session_id.as_deref(), Some("s1"));
        assert_eq!(files[0].days.len(), 1);
    }
}
