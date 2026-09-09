use crate::commands::chat_debug_log::{cleanup_orphaned_debug_log, inject_debug_file_arg, maybe_create_debug_log, spawn_debug_console};
use crate::commands::pending_registry::{reap_if, start_or_reject, stop_or_mark_pending, StartOutcome};
use crate::commands::process_tree::{descendant_pids, index_by_ppid, ProcessRecord};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::thread;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, RefreshKind, System};
use tauri::{AppHandle, Emitter, Manager, State};

// Companion to pty.rs's PtyMap, spawning `claude -p --output-format
// stream-json` as a plain piped subprocess instead of allocating a
// pseudo-terminal — chat mode has no terminal to draw into, so there's
// nothing for portable-pty to give it. Mirrors pty.rs's
// generation/pending-kill/self-reap shape so the two commands behave
// identically from the frontend's perspective.
//
// One invocation per TURN, not a long-lived process fed over stdin — `-p` is
// a one-shot query mode: it runs to completion (ending in a `result` event)
// and exits on its own. The frontend (useChatSession.ts) spawns a fresh
// `chat_start` per message, passing the turn's prompt positionally; nothing
// writes to this child's stdin, so it isn't even piped (Stdio::null()).
static NEXT_GENERATION: AtomicU64 = AtomicU64::new(0);

pub struct ChatSession {
    // Only the spawned PID is kept here, never the Child handle: the reader
    // thread owns the Child and blocks in child.wait(), so a session holding
    // it too (behind a Mutex) would make chat_kill wait on the very process
    // it's trying to kill. Killing by PID needs no shared handle — same
    // intent as PtySession::killer in pty.rs, which portable-pty gives us
    // for free and std::process::Child does not.
    pub pid: u32,
    pub generation: u64,
}

#[derive(Default)]
struct ChatMapInner {
    sessions: HashMap<String, ChatSession>,
    // See PtyMapInner::pending_kills — same kill-before-start race guard.
    pending_kills: HashSet<String>,
}

#[derive(Default)]
pub struct ChatMap(Mutex<ChatMapInner>);

impl ChatMap {
    // Recover from a poisoned lock rather than propagate the panic: a panic in
    // one chat command must not wedge every other pane's session ops.
    fn lock(&self) -> MutexGuard<'_, ChatMapInner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// The whole process tree to terminate for a session rooted at `root_pid`:
/// its descendants plus the root itself. Pure over an already-built ppid
/// index so the ordering/inclusion contract is testable without real
/// processes.
fn kill_list(index: &HashMap<u32, Vec<u32>>, root_pid: u32) -> Vec<u32> {
    let mut pids: Vec<u32> = descendant_pids(index, root_pid).into_iter().collect();
    pids.push(root_pid);
    pids
}

// Kill the session's WHOLE process tree, not just the direct child: the
// child is a `pwsh.exe -Command claude ...` wrapper, and terminating it
// leaves the `claude` (node) grandchild alive — still writing to the same
// session transcript, which is exactly the two-live-processes state chat
// mode exists to prevent. Reuses commands::process_tree's ppid walk rather
// than introducing a job-object abstraction alongside it.
fn kill_process_tree(root_pid: u32) {
    let mut system =
        System::new_with_specifics(RefreshKind::new().with_processes(ProcessRefreshKind::new()));
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::new());
    let processes: Vec<ProcessRecord> = system
        .processes()
        .values()
        .map(|proc| ProcessRecord {
            pid: proc.pid().as_u32(),
            ppid: proc.parent().map(|p| p.as_u32()),
        })
        .collect();
    for pid in kill_list(&index_by_ppid(&processes), root_pid) {
        if let Some(proc) = system.process(Pid::from_u32(pid)) {
            proc.kill();
        }
    }
}

// Kill the session OFF the ChatMap lock, on a detached thread — mirrors
// pty.rs's close_session_detached so a slow teardown (here, a full process
// table enumeration) can't stall the IPC thread or other panes. The reader
// thread's own child.wait() reaps the child once it's actually dead.
fn close_session_detached(session: ChatSession) {
    thread::spawn(move || kill_process_tree(session.pid));
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChatStartArgs {
    id: String,
    command: String,
    args: Vec<String>,
    cwd: Option<String>,
    #[serde(default)]
    env: HashMap<String, String>,
    // Opt-in, off by default: never on its own. Windows-only end to end — see
    // maybe_create_debug_log's own doc comment for why.
    #[serde(default)]
    debug_console: bool,
}

#[derive(Serialize, Clone)]
struct ChatEventPayload {
    id: String,
    // The parsed JSON value of one `claude -p --output-format stream-json`
    // line — forwarded as-is rather than typed here, since the event shape
    // is defined by Claude Code's own CLI, not this app. The frontend
    // (packages/shared) owns typing/validating it against the specific
    // event schemas (assistant text, tool_use, tool_result, etc.).
    event: serde_json::Value,
}

#[derive(Serialize, Clone)]
struct ChatStderrPayload {
    id: String,
    line: String,
}

#[derive(Serialize, Clone)]
struct ChatExitPayload {
    id: String,
    exit_code: Option<i64>,
}

/// Parse one line of `claude -p --output-format stream-json` stdout as JSON.
/// Real parsing (serde_json), not regex/string-scraping, per this repo's
/// "parse, don't regex" rule. A blank line (the stream's own line-buffering,
/// not a real event) or malformed JSON both come back `None` rather than
/// panicking the reader thread over one bad line.
fn parse_ndjson_line(line: &str) -> Option<serde_json::Value> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    serde_json::from_str(trimmed).ok()
}

#[tauri::command]
pub fn chat_start(
    app: AppHandle,
    state: State<'_, ChatMap>,
    args: ChatStartArgs,
) -> Result<(), String> {
    // Drop any stale session for this id (e.g. React StrictMode double-mount)
    // under the lock, closing it off-lock so a slow teardown can't block —
    // same shape as pty_start.
    {
        let mut inner = state.lock();
        if let Some(stale) = inner.sessions.remove(&args.id) {
            close_session_detached(stale);
        }
    }

    // Allocated before the child spawns (not after, as originally) because
    // the debug log's path needs it — see maybe_create_debug_log.
    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
    let debug_log_path = maybe_create_debug_log(args.debug_console, &args.id, generation);
    let effective_args: Vec<String> = match &debug_log_path {
        Some(path) => inject_debug_file_arg(&args.args, path),
        None => args.args.clone(),
    };

    let mut cmd = Command::new(&args.command);
    cmd.args(&effective_args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // An empty string (the frontend's `folder ?? ""` fallback when a pane's
    // cwd isn't resolved yet) is not a valid path — CreateProcess fails on
    // Windows given an empty working directory, so treat it as "no cwd"
    // rather than passing it through.
    if let Some(cwd) = args.cwd.as_ref().filter(|c| !c.is_empty()) {
        cmd.current_dir(cwd);
    }
    for (k, v) in &args.env {
        cmd.env(k, v);
    }

    // No console is ever opened for this generation on any of the three
    // early-return paths below (the earliest that happens is after
    // start_or_reject, further down) — remove the debug log created for it
    // directly, rather than leaving it to accumulate until the next
    // app-startup sweep (see sweep_stale_debug_logs' own doc comment for
    // why that's the only sweep, not a per-turn one).
    let fail_and_cleanup = |msg: String| -> Result<(), String> {
        cleanup_orphaned_debug_log(&debug_log_path);
        Err(msg)
    };
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => return fail_and_cleanup(e.to_string()),
    };
    let stdout = match child.stdout.take() {
        Some(stdout) => stdout,
        None => return fail_and_cleanup("chat_start: child has no stdout".to_string()),
    };
    let stderr = match child.stderr.take() {
        Some(stderr) => stderr,
        None => return fail_and_cleanup("chat_start: child has no stderr".to_string()),
    };

    let session = ChatSession {
        pid: child.id(),
        generation,
    };

    let outcome = {
        let mut inner = state.lock();
        let ChatMapInner { sessions, pending_kills } = &mut *inner;
        start_or_reject(sessions, pending_kills, args.id.clone(), session)
    };
    match outcome {
        // A kill was requested for this id while we were still spawning: tear
        // down what we just built instead of leaving it live and unreachable.
        //
        // Returns Err, unlike pty_start's identical branch: pty_start's
        // caller has no per-invocation "working" state gated on THIS start's
        // own completion (Terminal's status is derived from live screen
        // classification, not a promise), so a silently-accepted rejection
        // there is harmless. useChatSession.ts's `working` is only ever
        // cleared by a chat-exit event or this call's own rejection — and a
        // rejected start produces neither a reader thread nor a chat-exit —
        // so returning Ok(()) here left the pane's composer permanently
        // stuck on "Claude is working…" whenever this race was hit (e.g.
        // stop() racing a turn that had already self-reaped server-side, so
        // chat_kill found no registered session and armed a pending-kill
        // that then rejected the very next send). Verified live 2026-09-09.
        StartOutcome::RejectedPendingKill(session) => {
            close_session_detached(session);
            // The reader thread (which owns the child and calls child.wait())
            // is never spawned on this early-return path, so reap the child
            // here instead — a killed-but-never-waited child zombies on
            // Unix/macOS until the app exits (Child::drop does not reap).
            thread::spawn(move || {
                let _ = child.wait();
            });
            // Same reasoning as the spawn-failure branch above: no reader
            // thread means no sweep will ever clean this one up.
            cleanup_orphaned_debug_log(&debug_log_path);
            return Err("chat_start: rejected by a pending kill for this session id".to_string());
        }
        // A concurrent chat_start for the same id won the race and inserted
        // first — close the displaced (old) session off-lock so it isn't leaked.
        StartOutcome::Displaced(prev) => close_session_detached(prev),
        StartOutcome::Inserted => {}
    }

    if let Some(path) = &debug_log_path {
        spawn_debug_console(&args.id, generation, path);
    }

    // stderr isn't structured (auth errors, warnings, etc. — not
    // stream-json), so it's forwarded as plain lines rather than parsed.
    // Nothing here writes to debug_log_path — claude itself is the only
    // writer of that file (see inject_debug_file_arg) — so there's no
    // tee/synchronization for this thread to own.
    let app_handle_stderr = app.clone();
    let id_stderr = args.id.clone();
    thread::spawn(move || {
        let reader = BufReader::new(stderr);
        for line in reader.lines().map_while(Result::ok) {
            let _ = app_handle_stderr.emit(
                "chat-stderr",
                ChatStderrPayload { id: id_stderr.clone(), line },
            );
        }
    });

    let app_handle = app.clone();
    let id = args.id.clone();
    thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            if let Some(event) = parse_ndjson_line(&line) {
                let _ = app_handle.emit(
                    "chat-event",
                    ChatEventPayload { id: id.clone(), event },
                );
            }
        }

        let exit_code = child.wait().map(|s| s.code().map(i64::from)).ok().flatten();

        // Self-reap: remove this instance's ChatMap entry (if it's still the
        // live one) right here rather than waiting on a JS round trip — same
        // three-case collapse as pty.rs's reader thread (live → reap+emit,
        // already killed → suppress, superseded by a restart → suppress).
        let is_live = {
            let state = app_handle.state::<ChatMap>();
            let mut inner = state.lock();
            reap_if(&mut inner.sessions, &id, |s| s.generation == generation)
        };
        if is_live {
            let _ = app_handle.emit(
                "chat-exit",
                ChatExitPayload { id: id.clone(), exit_code },
            );
        }
    });

    Ok(())
}

#[tauri::command]
pub fn chat_kill(state: State<'_, ChatMap>, id: String) {
    let session = {
        let mut inner = state.lock();
        let ChatMapInner { sessions, pending_kills } = &mut *inner;
        stop_or_mark_pending(sessions, pending_kills, &id)
    };
    if let Some(session) = session {
        close_session_detached(session);
    }
}

/// Finds the transcript file whose name (minus `.jsonl`) matches `session_id`
/// — pure over an already-collected listing, so it's testable without a real
/// `~/.claude/projects` walk.
fn find_transcript_path<'a>(listing: &'a [super::usage::FileListing], session_id: &str) -> Option<&'a str> {
    listing
        .iter()
        .find(|f| std::path::Path::new(&f.path).file_stem().and_then(|s| s.to_str()) == Some(session_id))
        .map(|f| f.path.as_str())
}

/// Reads a session's full transcript from `~/.claude/projects/**/<session_id>.jsonl`
/// — the same file `claude` itself reads for `--resume`, and the same
/// listing `usage.rs` already walks for token-usage stats (reused here
/// rather than re-implementing the walk). Backfills the chat thread when
/// entering chat mode on a session whose prior turns happened in Terminal
/// mode (or an earlier chat-mode run this app instance never saw) — without
/// this, switching to chat on an already-started conversation looks empty
/// even though the conversation itself is real and resumable.
///
/// The match is deliberately not scoped to the calling workspace's project
/// directory: session ids are UUIDs, so a cross-project hit means the same
/// conversation, not a collision — and a session can legitimately be looked
/// up from a workspace whose path was normalised differently than when
/// `claude` first created the transcript.
#[tauri::command]
pub fn read_session_transcript(session_id: String) -> Result<Vec<serde_json::Value>, String> {
    let listing = super::usage::local_listing();
    let Some(path) = find_transcript_path(&listing, &session_id) else {
        return Ok(Vec::new());
    };
    let content = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    Ok(content.lines().filter_map(parse_ndjson_line).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::usage::FileListing;

    fn listing(path: &str) -> FileListing {
        FileListing { path: path.to_string(), size: 0, mtime: String::new() }
    }

    #[test]
    fn find_transcript_path_matches_by_file_stem_regardless_of_directory() {
        let files = vec![listing("/home/u/.claude/projects/foo/aaa.jsonl"), listing("/home/u/.claude/projects/bar/bbb.jsonl")];
        assert_eq!(find_transcript_path(&files, "bbb"), Some("/home/u/.claude/projects/bar/bbb.jsonl"));
    }

    #[test]
    fn find_transcript_path_is_none_when_no_file_matches() {
        let files = vec![listing("/home/u/.claude/projects/foo/aaa.jsonl")];
        assert_eq!(find_transcript_path(&files, "missing"), None);
    }

    #[test]
    fn find_transcript_path_does_not_partial_match_a_session_id_substring() {
        let files = vec![listing("/home/u/.claude/projects/foo/aaa-longer.jsonl")];
        assert_eq!(find_transcript_path(&files, "aaa"), None);
    }

    // start_or_reject/stop_or_mark_pending/reap_if's own race-condition logic
    // is unit-tested in pending_registry.rs (shared with pty.rs) — nothing
    // chat-specific to re-test there. This module's own testable surface is
    // the NDJSON line parser.

    fn rec(pid: u32, ppid: u32) -> ProcessRecord {
        ProcessRecord { pid, ppid: Some(ppid) }
    }

    // The `pwsh.exe -Command claude ...` shape: killing only the direct child
    // would leave the `claude` (node) grandchild writing to the transcript.
    #[test]
    fn kill_list_covers_the_whole_tree_including_the_root() {
        let processes = vec![rec(20, 10), rec(30, 20), rec(99, 1)];
        let mut pids = kill_list(&index_by_ppid(&processes), 10);
        pids.sort_unstable();
        assert_eq!(pids, vec![10, 20, 30]);
    }

    #[test]
    fn kill_list_is_just_the_root_when_it_has_no_descendants() {
        let processes = vec![rec(99, 1)];
        assert_eq!(kill_list(&index_by_ppid(&processes), 10), vec![10]);
    }

    #[test]
    fn parses_a_well_formed_json_line() {
        let value = parse_ndjson_line(r#"{"type":"assistant","text":"hi"}"#).unwrap();
        assert_eq!(value["type"], "assistant");
        assert_eq!(value["text"], "hi");
    }

    #[test]
    fn ignores_a_blank_line() {
        assert!(parse_ndjson_line("").is_none());
        assert!(parse_ndjson_line("   ").is_none());
    }

    #[test]
    fn ignores_malformed_json_instead_of_panicking() {
        assert!(parse_ndjson_line("not json").is_none());
        assert!(parse_ndjson_line(r#"{"unterminated":"#).is_none());
    }

    #[test]
    fn trims_surrounding_whitespace_before_parsing() {
        let value = parse_ndjson_line("  {\"type\":\"ping\"}  \r").unwrap();
        assert_eq!(value["type"], "ping");
    }

    // The debug-log subsystem (path naming, sweeping, argv-splicing, pwsh
    // quoting, console spawning) lives in chat_debug_log.rs now, tested
    // there — nothing chat_start-specific left to test here beyond what's
    // above.
}
