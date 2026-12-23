use crate::commands::osc::{OscEvent, OscScanner};
use crate::commands::pending_registry::{reap_if, start_or_reject, stop_or_mark_pending, StartOutcome};
use crate::commands::scrollback::{
    append_bytes_blocking, close_blocking, len_hint_blocking, ScrollbackLocks,
};
use crate::commands::ssh::{configured_host_options, host_option_args, ssh_argv_host, HostOptions};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State};

// Monotonic token stamped on every session instance. An `id` can be reused across
// instances (React StrictMode double-mount: start → kill → start), so the reader
// thread uses its generation to tell whether it's still the live session for that
// id before emitting pty-exit — otherwise a dead instance's exit gets misattributed
// to the live one (and the frontend would kill the live session).
static NEXT_GENERATION: AtomicU64 = AtomicU64::new(0);

pub struct PtySession {
    pub writer: Arc<Mutex<Box<dyn Write + Send>>>,
    // Wrapped in a Mutex (even though `resize` only needs `&self`) purely so it
    // can be cloned out from under the PtyMap lock like `writer` — Mutex<T> is
    // Sync as long as T: Send, sidestepping the question of whether the
    // portable_pty MasterPty impl is itself Sync.
    pub master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    // Independent killer split off the child handle so we can terminate (and let
    // the reader thread reap) the process even while it sits in `child.wait()`.
    pub killer: Box<dyn ChildKiller + Send + Sync>,
    pub generation: u64,
    // The spawned shell's own PID, root of the ppid chain background-shell
    // detection walks (see commands::process_tree) — None on the rare platform
    // where portable-pty can't report it, in which case detection just finds no
    // descendants rather than erroring.
    pub pid: Option<u32>,
    // Swappable so a frontend pane that was unmounted (workspace backgrounded,
    // not closed) can reattach a fresh Channel via `pty_attach` — the reader
    // thread below always sends through whatever channel is currently here
    // rather than the one captured when the child was spawned. It shares one
    // lock with the scrollback offset the reader has published, so the swap and
    // the split point it reports can never be observed half-updated.
    pub channel: Arc<Mutex<Sink<Channel<InvokeResponseBody>>>>,
}

/// The reader thread's live-channel target together with the scrollback position
/// it has published alongside the chunks it sent: `scrollback_end` is the
/// absolute end offset of the last chunk persisted (and sent) through this sink.
/// One mutex covers both, which is what makes `pty_attach`'s reported mark and
/// its channel swap atomic.
pub struct Sink<C> {
    // None while no pane is listening: output is still persisted, just not sent.
    channel: Option<C>,
    scrollback_end: Option<u64>,
}

/// The one thing the reader needs from a sink's channel: converting bytes into a
/// delivery. Narrowed to a trait so the publish/split contract is unit-testable
/// with a plain stand-in instead of a real Tauri channel.
pub(crate) trait SinkChannel {
    fn deliver(&mut self, chunk: Vec<u8>);
}

impl SinkChannel for Channel<InvokeResponseBody> {
    fn deliver(&mut self, chunk: Vec<u8>) {
        let _ = self.send(InvokeResponseBody::Raw(chunk));
    }
}

#[cfg(test)]
impl SinkChannel for Vec<Vec<u8>> {
    fn deliver(&mut self, chunk: Vec<u8>) {
        self.push(chunk);
    }
}

/// Publish the absolute end offset of the chunk just persisted and send it — both
/// under the sink's one lock, so a concurrent `swap_channel` lands either wholly
/// before or wholly after the pair and can never split a chunk across the
/// replay/live boundary. `None` publishes nothing (the append failed, or there is
/// no scrollback id): the previous offset stands, so a chunk that never reached
/// the file is never claimed as replayed.
fn publish_and_send<C: SinkChannel>(
    sink: &Mutex<Sink<C>>,
    scrollback_end: Option<u64>,
    chunk: Vec<u8>,
) {
    let mut sink = sink.lock().unwrap_or_else(|e| e.into_inner());
    if scrollback_end.is_some() {
        sink.scrollback_end = scrollback_end;
    }
    if let Some(channel) = sink.channel.as_mut() {
        channel.deliver(chunk);
    }
}

/// Swap a fresh channel into the sink and report the scrollback offset published
/// at that exact instant — the replay's end. Whatever the reader sends from here
/// on is live and belongs after that prefix.
fn swap_channel<C>(sink: &Mutex<Sink<C>>, channel: C) -> Option<u64> {
    let mut sink = sink.lock().unwrap_or_else(|e| e.into_inner());
    let published = sink.scrollback_end;
    sink.channel = Some(channel);
    published
}

/// Stop sending, unless another pane attached its own channel in the meantime.
/// Dropping the channel also lets the frontend free what its handler holds.
fn detach_channel<C>(sink: &Mutex<Sink<C>>, is_own: impl FnOnce(&C) -> bool) {
    let mut sink = sink.lock().unwrap_or_else(|e| e.into_inner());
    if sink.channel.as_ref().is_some_and(is_own) {
        sink.channel = None;
    }
}

#[derive(Default)]
struct PtyMapInner {
    sessions: HashMap<String, PtySession>,
    // Ids for which `pty_kill` ran before the matching `pty_start` finished
    // inserting its session (pane unmounted while the process was still
    // spawning). Checked-and-consumed under the SAME lock acquisition as the
    // insert in `pty_start`, so there's no window where a kill can be missed.
    pending_kills: HashSet<String>,
}

#[derive(Default)]
pub struct PtyMap(Mutex<PtyMapInner>);

impl PtyMap {
    // Recover from a poisoned lock rather than propagate the panic: a panic in one
    // PTY command must not wedge every other pane's session ops.
    fn lock(&self) -> MutexGuard<'_, PtyMapInner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    // Used by commands::process_tree to root its ppid-chain walk at this
    // session's own spawned PID.
    pub fn pid_for(&self, id: &str) -> Option<u32> {
        self.lock().sessions.get(id).and_then(|s| s.pid)
    }
}

// Kill + drop the session OFF the PtyMap lock, on a detached thread: dropping a
// PtySession closes its ConPTY master, which on Windows calls ClosePseudoConsole
// and can block until conhost drains — under the lock that would stall the IPC
// thread and block other panes. kill() still fires so a child ignoring the closed
// pipe is reaped by the reader thread blocked in child.wait().
fn close_session_detached(mut session: PtySession) {
    thread::spawn(move || {
        let _ = session.killer.kill();
        drop(session);
    });
}

/// Core of `pty_attach`: if a session is registered for `id`, run `swap` on it
/// (used to replace its channel) and report what the swap returned; otherwise
/// report `None` so the caller falls back to `pty_start`. Generic over the
/// stored value and the swap's own result so the lookup/swap contract is
/// unit-testable without a real PtySession/Channel.
fn attach_if_present<V, M>(
    sessions: &HashMap<String, V>,
    id: &str,
    swap: impl FnOnce(&V) -> M,
) -> Option<M> {
    sessions.get(id).map(swap)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PtyStartArgs {
    id: String,
    command: String,
    args: Vec<String>,
    cwd: Option<String>,
    rows: u16,
    cols: u16,
    #[serde(default)]
    env: HashMap<String, String>,
    // When set, the reader thread below persists every chunk directly (rather
    // than relying on the frontend to do it) — output survives a pane being
    // backgrounded (workspace switched away from) with no listener attached.
    scrollback_id: Option<String>,
}

#[derive(Serialize, Clone)]
struct PtyExitPayload {
    id: String,
    exit_code: Option<i64>,
}

#[derive(Serialize, Clone)]
struct PtyCwdPayload {
    id: String,
    cwd: String,
}

#[derive(Serialize, Clone)]
struct PtyReadyPayload {
    id: String,
}

/// The host's registered options go ahead of the frontend's argv so they land
/// among the ssh options, before `--` and the host.
fn pty_command_args(
    is_remote: bool,
    args: &[String],
    options_for: impl FnOnce(&str) -> HostOptions,
) -> Vec<String> {
    let options = if is_remote { ssh_argv_host(args).map(options_for) } else { None };
    host_option_args(&options.unwrap_or_default()).into_iter().chain(args.iter().cloned()).collect()
}

/// What other terminals set to identify themselves. Atelier inherits these when
/// it is started from one, and programs in a pane would take them for its own.
const OTHER_TERMINAL_ENV: &[&str] = &[
    "ALACRITTY_WINDOW_ID",
    "GHOSTTY_RESOURCES_DIR",
    "ITERM_SESSION_ID",
    "KITTY_PID",
    "KITTY_WINDOW_ID",
    "KONSOLE_VERSION",
    "LC_TERMINAL",
    "LC_TERMINAL_VERSION",
    "STY",
    "TERMINAL_EMULATOR",
    "TERM_SESSION_ID",
    "TMUX",
    "TMUX_PANE",
    "VTE_VERSION",
    "WEZTERM_PANE",
    "WT_SESSION",
    "ZELLIJ",
];

/// ssh sends its own TERM to the host with the pty request, but nothing else:
/// `remoteBashScript` (lib/agents.ts) exports the other variables there.
fn set_session_env(cmd: &mut CommandBuilder, version: &str, user_env: &HashMap<String, String>) {
    for name in OTHER_TERMINAL_ENV {
        cmd.env_remove(name);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "atelier");
    cmd.env("TERM_PROGRAM_VERSION", version);
    for (name, value) in user_env {
        cmd.env(name, value);
    }
}

/// The offset `pty_start` seeds the sink's published mark with, before the
/// session has emitted anything: the scrollback file's current size, or 0 when
/// there is none — and 0 as well when there is no scrollback id at all, since a
/// live session must still report a mark. Only `None` means "no live session",
/// never "nothing persisted".
fn seed_scrollback_end(
    scrollback_id: Option<&str>,
    hint: impl FnOnce(&str) -> Option<u64>,
) -> Option<u64> {
    Some(scrollback_id.and_then(hint).unwrap_or(0))
}

#[tauri::command]
pub fn pty_start(
    app: AppHandle,
    state: State<'_, PtyMap>,
    args: PtyStartArgs,
    on_data: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    // Drop any stale session for this id (e.g. React StrictMode double-mount) under
    // the lock, closing it off-lock so a slow ConPTY teardown can't block.
    {
        let mut inner = state.lock();
        if let Some(stale) = inner.sessions.remove(&args.id) {
            close_session_detached(stale);
        }
    }

    // Off-lock: process spawn + filesystem IO are slow; holding the PtyMap lock across
    // them would block pty_write/pty_resize/teardown on every other pane.
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: args.rows,
            cols: args.cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    // ssh is the only command that hosts a POSIX shell on a remote host; every
    // other local command (pwsh.exe) hosts a Windows shell — see OscScanner's
    // is_remote doc comment for why this distinction matters for OSC 7 parsing.
    let is_remote = args.command.eq_ignore_ascii_case("ssh");

    let mut cmd = CommandBuilder::new(&args.command);
    for arg in pty_command_args(is_remote, &args.args, configured_host_options) {
        cmd.arg(arg);
    }
    if let Some(cwd) = args.cwd.as_ref() {
        cmd.cwd(cwd);
    }
    set_session_env(&mut cmd, &app.package_info().version.to_string(), &args.env);

    let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let pid = child.process_id();
    let killer = child.clone_killer();

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
    // Seed the published offset with what the scrollback already holds, so a live
    // session that has not emitted a chunk yet still reports a mark (an empty
    // replay when there is nothing to replay) rather than "no live session".
    let scrollback_end = seed_scrollback_end(args.scrollback_id.as_deref(), |sb_id| {
        let locks = app.state::<ScrollbackLocks>();
        len_hint_blocking(&app, &locks, sb_id).ok()
    });
    let channel = Arc::new(Mutex::new(Sink { channel: Some(on_data), scrollback_end }));
    let reader_channel = channel.clone();
    let session = PtySession {
        writer: Arc::new(Mutex::new(writer)),
        master: Arc::new(Mutex::new(pair.master)),
        killer,
        generation,
        pid,
        channel,
    };

    let outcome = {
        let mut inner = state.lock();
        let PtyMapInner { sessions, pending_kills } = &mut *inner;
        start_or_reject(sessions, pending_kills, args.id.clone(), session)
    };
    match outcome {
        // A kill was requested for this id while we were still spawning: tear
        // down what we just built instead of leaving it live and unreachable
        // (the frontend already unsubscribed its exit listener for this id) —
        // and skip spawning the reader thread for a session that's already gone.
        StartOutcome::RejectedPendingKill(session) => {
            close_session_detached(session);
            // The reader thread (which owns the child and calls child.wait())
            // is never spawned on this early-return path, so reap the child
            // here instead — a killed-but-never-waited child zombies on
            // Unix/macOS until the app exits (Child::drop does not reap).
            thread::spawn(move || {
                let _ = child.wait();
            });
            return Ok(());
        }
        // A concurrent pty_start for the same id won the race and inserted
        // first — close the displaced (old) session off-lock so it isn't leaked.
        StartOutcome::Displaced(prev) => close_session_detached(prev),
        StartOutcome::Inserted => {}
    }

    let app_handle = app.clone();
    let id = args.id.clone();
    let scrollback_id = args.scrollback_id.clone();
    thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut osc_scanner = OscScanner::new(is_remote);
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    // Persist first, then publish the offset it ends at together
                    // with the send below — the scrollback lock is taken and
                    // released here, never under the sink lock.
                    let scrollback_end = match scrollback_id.as_deref() {
                        Some(sb_id) => {
                            let locks = app_handle.state::<ScrollbackLocks>();
                            append_bytes_blocking(&app_handle, &locks, sb_id, &buf[..n]).ok()
                        }
                        None => None,
                    };
                    for event in osc_scanner.scan(&buf[..n]) {
                        match event {
                            OscEvent::Cwd(cwd) => {
                                let _ = app_handle.emit(
                                    "pty-cwd",
                                    PtyCwdPayload { id: id.clone(), cwd },
                                );
                            }
                            OscEvent::Ready => {
                                let _ = app_handle.emit(
                                    "pty-ready",
                                    PtyReadyPayload { id: id.clone() },
                                );
                            }
                        }
                    }
                    // Forward raw bytes over whichever channel is currently
                    // attached — a pane reattaching after a background-unmount
                    // swaps this via `pty_attach`. No UTF-8 decode here, so
                    // multi-byte chars split across reads stay intact for
                    // xterm's streaming decoder to reassemble.
                    publish_and_send(&reader_channel, scrollback_end, buf[..n].to_vec());
                }
                Err(_) => break,
            }
        }
        // The session is done producing output: close the scrollback writer
        // now (flushing whatever's still buffered) instead of just flushing
        // and leaving its file handle open for the rest of the app's
        // lifetime — a pane that's fully closed may never hit another flush
        // point (read/clear/app-exit), and every session would otherwise pin
        // an open handle forever.
        if let Some(sb_id) = scrollback_id.as_deref() {
            let locks = app_handle.state::<ScrollbackLocks>();
            close_blocking(&locks, sb_id);
        }
        let exit_code = child.wait().map(|s| s.exit_code() as i64).ok();

        // Self-reap: remove this instance's PtyMap entry (if it's still the live
        // one) right here, rather than waiting on a JS round trip that may never
        // come (webview reload, HMR, or a listener race). Three cases collapse to
        // one check: entry present with our generation = live (reap + emit);
        // entry absent = already killed via pty_kill (suppress); entry present
        // with a newer generation = replaced by a restart (suppress, don't touch
        // the newer session). Suppressing matters because pty-exit is keyed only
        // by id, so a stale exit would otherwise be attributed to the live session.
        let is_live = {
            let state = app_handle.state::<PtyMap>();
            let mut inner = state.lock();
            reap_if(&mut inner.sessions, &id, |s| s.generation == generation)
        };
        if is_live {
            let _ = app_handle.emit(
                "pty-exit",
                PtyExitPayload {
                    id: id.clone(),
                    exit_code,
                },
            );
        }
    });

    Ok(())
}

// Attach a fresh channel to an already-running session (e.g. a pane whose
// workspace was backgrounded and is now being remounted) without touching the
// child process — the reader thread keeps running throughout, forwarding to
// whatever channel is current. Reports the scrollback offset published at the
// moment of the swap, i.e. the end of the prefix the caller has to replay before
// treating anything the channel delivers as live. `None` only when no live
// session exists for `id` (the caller then falls back to `pty_start`); a live
// session always reports a mark, `Some(0)` when it has nothing to replay.
#[tauri::command]
pub fn pty_attach(
    state: State<'_, PtyMap>,
    id: String,
    on_data: Channel<InvokeResponseBody>,
) -> Result<Option<u64>, String> {
    let inner = state.lock();
    Ok(attach_if_present(&inner.sessions, &id, |session| {
        swap_channel(&session.channel, on_data)
    })
    .flatten())
}

// Stop streaming to a pane that was unmounted while its session goes on. The
// reader thread keeps persisting, so a later `pty_attach` replays what was missed.
#[tauri::command]
pub fn pty_detach(state: State<'_, PtyMap>, id: String, channel_id: u32) {
    let sink = state.lock().sessions.get(&id).map(|s| s.channel.clone());
    if let Some(sink) = sink {
        detach_channel(&sink, |channel| channel.id() == channel_id);
    }
}

#[tauri::command]
pub fn pty_write(state: State<'_, PtyMap>, id: String, data: String) -> Result<(), String> {
    // Clone the writer handle under the lock, then release it before the
    // blocking write — mirroring the off-lock pattern already used for
    // spawn/teardown (see close_session_detached above) so a wedged pane (child
    // not draining stdin) can't stall every other pane's write/resize/start/kill.
    let writer = {
        let inner = state.lock();
        inner.sessions.get(&id).map(|s| s.writer.clone())
    }
    .ok_or_else(|| format!("no pty session: {id}"))?;
    let mut writer = writer.lock().unwrap_or_else(|e| e.into_inner());
    writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(
    state: State<'_, PtyMap>,
    id: String,
    rows: u16,
    cols: u16,
) -> Result<(), String> {
    let master = {
        let inner = state.lock();
        inner.sessions.get(&id).map(|s| s.master.clone())
    };
    if let Some(master) = master {
        let master = master.lock().unwrap_or_else(|e| e.into_inner());
        master
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn pty_kill(state: State<'_, PtyMap>, id: String) {
    // Take the session out under the lock, then release the lock before the
    // (potentially blocking) kill+drop so a slow ConPTY teardown can't stall
    // other panes or the IPC worker thread. If the session hasn't been
    // inserted yet (pty_start is still spawning it), mark the id as pending-kill
    // so pty_start tears it down the moment it's created instead of leaving it live.
    let session = {
        let mut inner = state.lock();
        let PtyMapInner { sessions, pending_kills } = &mut *inner;
        stop_or_mark_pending(sessions, pending_kills, &id)
    };
    if let Some(session) = session {
        close_session_detached(session);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    // The generic race primitives (start_or_reject/stop_or_mark_pending) are
    // unit-tested in pending_registry. Here we exercise the compositions the
    // real pty_start/pty_kill/pty_attach/reader-thread produce TOGETHER, using
    // plain stand-ins for the stored value instead of a real PtySession —
    // spawning a real ConPTY here is unnecessary (the logic doesn't touch the
    // PTY at all) and, worse, has hung the test binary in CI-like environments.

    // pty_kill arriving between the reader-thread's absence and pty_start's
    // insert (pane unmounted mid-spawn) must reject the start end-to-end, not
    // leave a live, unreachable session — the exact sequence pty_kill then
    // pty_start run against the shared registry.
    #[test]
    fn kill_arriving_between_stop_and_start_rejects_the_start() {
        let mut sessions: HashMap<String, u64> = HashMap::new();
        let mut pending_kills: HashSet<String> = HashSet::new();

        assert!(stop_or_mark_pending(&mut sessions, &mut pending_kills, "a").is_none());
        assert!(pending_kills.contains("a"));

        match start_or_reject(&mut sessions, &mut pending_kills, "a".to_string(), 7u64) {
            StartOutcome::RejectedPendingKill(session) => assert_eq!(session, 7),
            _ => panic!("expected the interleaved kill to reject the start"),
        }
        assert!(!sessions.contains_key("a"));
        assert!(pending_kills.is_empty());
    }

    // pty_attach against a live id runs its channel swap and reports the offset
    // the swap published; once the reader thread has self-reaped that id (child
    // exited), a later attach for the same id finds nothing and reports none — no
    // stale entry, no panic — so the caller falls back to pty_start.
    #[test]
    fn attach_swaps_on_live_id_then_reports_missing_after_self_reap() {
        use std::cell::Cell;
        let mut sessions: HashMap<String, Cell<u64>> = HashMap::new();
        sessions.insert("a".to_string(), Cell::new(1));

        let reported = attach_if_present(&sessions, "a", |cell| {
            cell.set(2);
            Some(7u64)
        });
        assert_eq!(reported, Some(Some(7)));
        assert_eq!(sessions.get("a").unwrap().get(), 2);

        // Reader thread's self-reap removes the live instance.
        assert!(reap_if(&mut sessions, "a", |_| true));

        let reported_again = attach_if_present(&sessions, "a", |cell| {
            cell.set(3);
            Some(7u64)
        });
        assert_eq!(reported_again, None, "no live session, so no mark to replay up to");
        assert_eq!(sessions.len(), 0, "the swap must not have run");
    }

    // reap_if itself (self-reap-by-generation semantics) is unit-tested in
    // pending_registry.rs.

    // Sanity check that Cursor (a plain in-memory Write+Read impl) is usable
    // through the same Arc<Mutex<Box<dyn Write+Send>>> shape as the real writer,
    // confirming the type narrowing in pty_write compiles the way it's exercised.
    #[test]
    fn writer_arc_mutex_shape_is_clonable_and_writable() {
        let writer: Arc<Mutex<Box<dyn Write + Send>>> =
            Arc::new(Mutex::new(Box::new(Cursor::new(Vec::new()))));
        let cloned = writer.clone();
        cloned.lock().unwrap().write_all(b"hi").unwrap();
        drop(cloned);
        // Ensure the write is visible through the original handle too.
        writer.lock().unwrap().flush().unwrap();
    }

    // The publish/send + swap pair is what makes the reattach split point
    // atomic: the chunk and the offset it ends at are published under ONE lock,
    // so pty_attach can never observe a channel that has moved on without the
    // offset (or vice versa). Plain stand-ins for the channel — `Vec<Vec<u8>>`
    // collects chunks exactly where a real Channel would send them.
    type TestSink = Mutex<Sink<Vec<Vec<u8>>>>;

    fn test_sink() -> TestSink {
        Mutex::new(Sink { channel: Some(Vec::new()), scrollback_end: None })
    }

    fn delivered(sink: &TestSink) -> Vec<Vec<u8>> {
        sink.lock().unwrap().channel.clone().unwrap_or_default()
    }

    fn published(sink: &TestSink) -> Option<u64> {
        sink.lock().unwrap().scrollback_end
    }

    // Every chunk of the stream is accounted for exactly once: the replayed
    // prefix (everything at or below the reported mark) plus the chunks the new
    // channel delivers (everything past it) covers the whole stream, in order,
    // with no overlap.
    fn assert_exact_partition(chunks: &[(&[u8], u64)], mark: Option<u64>, delivered: &[Vec<u8>]) {
        let mark = mark.expect("a live session must report the offset published when it was swapped");
        let replayed: Vec<Vec<u8>> = chunks
            .iter()
            .filter(|(_, end)| *end <= mark)
            .map(|(bytes, _)| bytes.to_vec())
            .collect();
        let live: Vec<Vec<u8>> = chunks
            .iter()
            .filter(|(_, end)| *end > mark)
            .map(|(bytes, _)| bytes.to_vec())
            .collect();
        assert_eq!(delivered, live.as_slice(), "every chunk past the mark must be delivered live, in order");
        assert_eq!(
            replayed.len() + live.len(),
            chunks.len(),
            "the replayed prefix and the delivered tail must partition the stream"
        );
    }

    #[test]
    fn attach_reports_the_end_published_with_the_last_chunk() {
        let sink = test_sink();
        publish_and_send(&sink, Some(5), b"AAAAA".to_vec());
        assert_eq!(delivered(&sink), vec![b"AAAAA".to_vec()], "the chunk went to the channel attached at the time");

        let mark = swap_channel(&sink, Vec::new());
        assert_eq!(mark, Some(5));
        assert_eq!(published(&sink), Some(5));
        assert!(delivered(&sink).is_empty(), "the fresh channel starts empty");
    }

    // The reader appends a chunk to the scrollback BEFORE it publishes and
    // sends it. An attach landing in that window must not claim the chunk as
    // part of the replay: it is not published yet, so it is delivered live.
    #[test]
    fn attach_between_append_and_publish_leaves_the_chunk_to_the_new_channel() {
        let sink = test_sink();
        publish_and_send(&sink, Some(5), b"AAAAA".to_vec());

        // The append for B has happened (it ends at 10) but nothing is published.
        let mark = swap_channel(&sink, Vec::new());
        assert_eq!(mark, Some(5), "an unpublished chunk must not be in the reported prefix");

        publish_and_send(&sink, Some(10), b"BBBBB".to_vec());
        assert_eq!(delivered(&sink), vec![b"BBBBB".to_vec()], "B is delivered live on the new channel");
    }

    #[test]
    fn every_chunk_is_replayed_or_delivered_but_never_both() {
        let chunks: Vec<(&[u8], u64)> = vec![(b"aaa", 3), (b"bbb", 6), (b"ccc", 9)];

        // Swap between chunks: A is replayed, B and C are delivered.
        let sink = test_sink();
        publish_and_send(&sink, Some(3), chunks[0].0.to_vec());
        let mark = swap_channel(&sink, Vec::new());
        publish_and_send(&sink, Some(6), chunks[1].0.to_vec());
        publish_and_send(&sink, Some(9), chunks[2].0.to_vec());
        assert_exact_partition(&chunks, mark, &delivered(&sink));

        // Swap cannot land between a publish and its own send — they are one
        // locked operation — so a chunk is either wholly replayed or wholly
        // delivered. Nothing published yet is missing from the mark.
        let sink = test_sink();
        publish_and_send(&sink, Some(3), chunks[0].0.to_vec());
        publish_and_send(&sink, Some(6), chunks[1].0.to_vec());
        let mark = swap_channel(&sink, Vec::new());
        assert_eq!(mark, Some(6));
        publish_and_send(&sink, Some(9), chunks[2].0.to_vec());
        assert_exact_partition(&chunks, mark, &delivered(&sink));

        // Swap racing a send: whichever side wins, the partition stays exact.
        for _ in 0..64 {
            let sink = Arc::new(test_sink());
            publish_and_send(&sink, Some(3), chunks[0].0.to_vec());
            let writer = sink.clone();
            let reader = std::thread::spawn(move || {
                publish_and_send(&writer, Some(6), b"bbb".to_vec());
                publish_and_send(&writer, Some(9), b"ccc".to_vec());
            });
            let mark = swap_channel(&sink, Vec::new());
            reader.join().unwrap();
            assert_exact_partition(&chunks, mark, &delivered(&sink));
        }
    }

    #[test]
    fn output_produced_while_detached_is_left_to_the_next_replay() {
        let chunks: Vec<(&[u8], u64)> = vec![(b"aaa", 3), (b"bbb", 6), (b"ccc", 9)];
        let sink = test_sink();
        publish_and_send(&sink, Some(3), chunks[0].0.to_vec());

        detach_channel(&sink, |_| true);
        publish_and_send(&sink, Some(6), chunks[1].0.to_vec());
        assert!(delivered(&sink).is_empty());

        let mark = swap_channel(&sink, Vec::new());
        assert_eq!(mark, Some(6));
        publish_and_send(&sink, Some(9), chunks[2].0.to_vec());
        assert_exact_partition(&chunks, mark, &delivered(&sink));
    }

    #[test]
    fn a_late_detach_leaves_the_channel_of_a_newer_pane_in_place() {
        let sink = test_sink();
        detach_channel(&sink, |_| false);
        publish_and_send(&sink, Some(3), b"aaa".to_vec());
        assert_eq!(delivered(&sink), vec![b"aaa".to_vec()]);
    }

    // pty_attach's `None` means "no live session for this id" and nothing else: a
    // live session must always report a mark, even one with no scrollback to
    // replay (`Some(0)`, an empty prefix) — reporting `None` there would read as
    // "no live session" on the hook side and spawn a duplicate child.
    #[test]
    fn a_live_session_without_a_scrollback_id_still_reports_a_mark() {
        assert_eq!(
            seed_scrollback_end(None, |_| panic!("must not look up a hint without an id")),
            Some(0)
        );
        assert_eq!(seed_scrollback_end(Some("sb"), |id| Some(id.len() as u64 * 3)), Some(6));
        assert_eq!(seed_scrollback_end(Some("sb"), |_| None), Some(0));
    }

    fn strings(args: &[&str]) -> Vec<String> {
        args.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn pty_command_args_put_the_hosts_options_ahead_of_the_ssh_argv() {
        let args = strings(&["-t", "--", "prod", "bash -s"]);
        let mut looked_up = None;
        let argv = pty_command_args(true, &args, |host| {
            looked_up = Some(host.to_string());
            HostOptions {
                hostname: Some("10.0.0.1".into()),
                port: Some(2222),
                identity_file: Some("/keys/prod".into()),
                ..HostOptions::default()
            }
        });
        assert_eq!(looked_up.as_deref(), Some("prod"));
        assert_eq!(
            argv,
            strings(&[
                "-o", "HostName=10.0.0.1", "-o", "Port=2222", "-i", "/keys/prod", "-o", "IdentitiesOnly=yes",
                "-t", "--", "prod", "bash -s",
            ])
        );
    }

    #[test]
    fn pty_command_args_pass_the_argv_through_when_nothing_is_registered() {
        let args = strings(&["--", "prod"]);
        assert_eq!(pty_command_args(true, &args, |_| HostOptions::default()), args);
    }

    #[test]
    fn pty_command_args_never_add_host_options_for_a_local_command() {
        let args = strings(&["-NoLogo", "--", "prod"]);
        let argv = pty_command_args(false, &args, |_| panic!("must not look up host options"));
        assert_eq!(argv, args);
    }

    #[test]
    fn a_session_reports_atelier_as_its_terminal_unless_the_user_says_otherwise() {
        let mut cmd = CommandBuilder::new("sh");
        cmd.env("TERM", "dumb");
        cmd.env("TERM_PROGRAM", "vscode");
        cmd.env("TERM_PROGRAM_VERSION", "9.9");
        cmd.env("TMUX", "/tmp/tmux");
        cmd.env("KITTY_WINDOW_ID", "1");
        cmd.env("PATH", "/bin");
        let user_env = HashMap::from([
            ("COLORTERM".to_string(), "24bit".to_string()),
            ("KITTY_WINDOW_ID".to_string(), "7".to_string()),
        ]);

        set_session_env(&mut cmd, "2.46.7", &user_env);

        let get = |name: &str| cmd.get_env(name).and_then(|v| v.to_str());
        assert_eq!(get("TERM"), Some("xterm-256color"));
        assert_eq!(get("TERM_PROGRAM"), Some("atelier"));
        assert_eq!(get("TERM_PROGRAM_VERSION"), Some("2.46.7"));
        assert_eq!(get("TMUX"), None);
        assert_eq!(get("PATH"), Some("/bin"));
        assert_eq!(get("COLORTERM"), Some("24bit"));
        assert_eq!(get("KITTY_WINDOW_ID"), Some("7"));
    }
}
