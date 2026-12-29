use crate::commands::osc::{OscEvent, OscScanner};
use crate::commands::pending_registry::{reap_if, start_or_reject, stop_or_mark_pending, StartOutcome};
#[cfg(unix)]
use crate::commands::pty_input::BlockedWrite;
use crate::commands::pty_input::InputQueue;
use crate::commands::pty_output::{Output, SinkChannel, EXIT_DELIVERY_LIMIT};
use crate::commands::scrollback::{
    append_bytes_blocking, close_blocking, len_hint_blocking, ScrollbackLocks,
};
use crate::commands::ssh::{configured_host_options, host_option_args, ssh_argv_host, HostOptions};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::Read;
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
    pub input: InputQueue,
    // Wrapped in a Mutex (even though `resize` only needs `&self`) purely so it
    // can be cloned out from under the PtyMap lock — Mutex<T> is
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
    // rather than the one captured when the child was spawned.
    pub output: Arc<Output<Channel<InvokeResponseBody>>>,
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

    pub fn detach_all(&self) {
        for session in self.lock().sessions.values() {
            session.output.detach(|_| true);
        }
    }

    fn output_of(&self, id: &str) -> Option<Arc<Output<Channel<InvokeResponseBody>>>> {
        self.lock().sessions.get(id).map(|s| s.output.clone())
    }
}

// Kill + drop the session OFF the PtyMap lock, on a detached thread: dropping a
// PtySession closes its ConPTY master, which on Windows calls ClosePseudoConsole
// and can block until conhost drains — under the lock that would stall the IPC
// thread and block other panes. kill() still fires so a child ignoring the closed
// pipe is reaped by the reader thread blocked in child.wait().
fn close_session_detached(mut session: PtySession) -> thread::JoinHandle<()> {
    // Here and not on the thread: nothing read once pty_kill has returned is saved.
    // It also lets a paused reader go on, since on Windows the drop below waits
    // until the output is drained.
    session.output.close();
    thread::spawn(move || {
        let _ = session.killer.kill();
        drop(session);
    })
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

/// Hands everything the program writes to `persist`, which reports the scrollback
/// offset it ends at, then to the pane. Returns once the output has ended and the
/// pane has it.
fn read_output<C: SinkChannel>(
    mut reader: Box<dyn Read + Send>,
    output: &Output<C>,
    mut persist: impl FnMut(&[u8]) -> Option<u64>,
) {
    let mut buf = [0u8; 4096];
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) if output.is_closed() => {}
            Ok(n) => {
                // Raw bytes, no UTF-8 decode: a multi-byte char split across reads
                // stays intact for xterm's streaming decoder to reassemble.
                let scrollback_end = persist(&buf[..n]);
                output.publish(scrollback_end, &buf[..n]);
                output.wait_for_pane();
            }
        }
    }
    output.finish(EXIT_DELIVERY_LIMIT);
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

    let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    #[cfg(unix)]
    let blocked_write = BlockedWrite::of(&*pair.master);

    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
    // Seed the published offset with what the scrollback already holds, so a live
    // session that has not emitted a chunk yet still reports a mark (an empty
    // replay when there is nothing to replay) rather than "no live session".
    let scrollback_end = seed_scrollback_end(args.scrollback_id.as_deref(), |sb_id| {
        let locks = app.state::<ScrollbackLocks>();
        len_hint_blocking(&app, &locks, sb_id).ok()
    });
    let output = Arc::new(Output::new(on_data, scrollback_end));
    let reader_output = output.clone();
    let session = PtySession {
        input: InputQueue::start(writer),
        master: Arc::new(Mutex::new(pair.master)),
        killer,
        generation,
        pid,
        output,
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
        StartOutcome::Displaced(prev) => drop(close_session_detached(prev)),
        StartOutcome::Inserted => {}
    }

    let app_handle = app.clone();
    let id = args.id.clone();
    let scrollback_id = args.scrollback_id.clone();
    let group_output = reader_output.clone();
    thread::spawn(move || group_output.send_groups());
    thread::spawn(move || {
        let mut osc_scanner = OscScanner::new(is_remote);
        read_output(reader, &reader_output, |chunk| {
            // The scrollback lock is taken and released here, never while the
            // output is published or paused.
            let scrollback_end = scrollback_id.as_deref().and_then(|sb_id| {
                let locks = app_handle.state::<ScrollbackLocks>();
                append_bytes_blocking(&app_handle, &locks, sb_id, chunk).ok()
            });
            for event in osc_scanner.scan(chunk) {
                match event {
                    OscEvent::Cwd(cwd) => {
                        let _ = app_handle.emit("pty-cwd", PtyCwdPayload { id: id.clone(), cwd });
                    }
                    OscEvent::Ready => {
                        let _ = app_handle.emit("pty-ready", PtyReadyPayload { id: id.clone() });
                    }
                }
            }
            scrollback_end
        });
        // The session is done producing output: close the scrollback writer
        // now (flushing whatever's still buffered) instead of just flushing
        // and leaving its file handle open for the rest of the app's
        // lifetime — a pane that's fully closed may never hit another flush
        // point (read/clear/app-exit), and every session would otherwise pin
        // an open handle forever.
        // Not after a close: the writer may serve the pane's next session by now.
        if let Some(sb_id) = scrollback_id.as_deref().filter(|_| !reader_output.is_closed()) {
            let locks = app_handle.state::<ScrollbackLocks>();
            close_blocking(&locks, sb_id);
        }
        let exit_code = child.wait().map(|s| s.exit_code() as i64).ok();
        #[cfg(unix)]
        blocked_write.release();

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
        session.output.attach(on_data)
    })
    .flatten())
}

// Stop streaming to a pane that was unmounted while its session goes on. The
// reader thread keeps persisting, so a later `pty_attach` replays what was missed.
#[tauri::command]
pub fn pty_detach(state: State<'_, PtyMap>, id: String, channel_id: u32) {
    if let Some(output) = state.output_of(&id) {
        output.detach(|channel| channel.id() == channel_id);
    }
}

// The totals of one channel, reported by its pane (lib/outputAck.ts). They set how
// far reading may run ahead of the pane.
#[tauri::command]
pub fn pty_ack(state: State<'_, PtyMap>, id: String, channel_id: u32, received: u64, parsed: u64) {
    if let Some(output) = state.output_of(&id) {
        output.acknowledge(|channel| channel.id() == channel_id, received, parsed);
    }
}

// Only queues the input, so it returns before the program has read it. Rejects when
// the session is gone, when it no longer takes input, or when too much is waiting.
#[tauri::command]
pub fn pty_write(state: State<'_, PtyMap>, id: String, data: String) -> Result<(), String> {
    match state.lock().sessions.get(&id) {
        Some(session) => session.input.push(data),
        None => Err(format!("no pty session: {id}")),
    }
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

/// `pty_kill` that resolves once the terminal is closed, so that another
/// process can take over its conversation.
#[tauri::command]
pub async fn pty_stop(state: State<'_, PtyMap>, id: String) -> Result<(), String> {
    let session = state.lock().sessions.remove(&id);
    if let Some(session) = session {
        let closing = close_session_detached(session);
        tauri::async_runtime::spawn_blocking(move || closing.join()).await.map_err(|e| e.to_string())?.map_err(|_| "Couldn't close the terminal")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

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

// A real PTY, driven the way `pty_start` drives it. Not on Windows, where a ConPTY
// has hung the test binary (see above).
#[cfg(all(test, unix))]
mod pty_flow_tests {
    use super::*;
    use crate::commands::pty_output::{GROUP_INTERVAL, HIGH_WATERMARK, MAX_GROUP_BYTES};
    use std::sync::atomic::AtomicUsize;
    use std::sync::mpsc::{self, Receiver};
    use std::time::{Duration, Instant};

    struct Session {
        pty: PtySession,
        child: Box<dyn portable_pty::Child + Send + Sync>,
        messages: Receiver<Vec<u8>>,
        persisted: Arc<AtomicUsize>,
        reader: thread::JoinHandle<()>,
        blocked_write: BlockedWrite,
        started: Instant,
    }

    fn start(script: &str) -> Session {
        let size = PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 };
        let pair = native_pty_system().openpty(size).unwrap();
        let mut cmd = CommandBuilder::new("sh");
        cmd.args(["-c", script]);
        let child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let (sender, messages) = mpsc::channel();
        let channel = Channel::new(move |body| {
            if let InvokeResponseBody::Raw(bytes) = body {
                let _ = sender.send(bytes);
            }
            Ok(())
        });
        let output = Arc::new(Output::new(channel, None));
        let (groups, publisher) = (output.clone(), output.clone());
        thread::spawn(move || groups.send_groups());
        let persisted = Arc::new(AtomicUsize::new(0));
        let count = persisted.clone();
        let reader = pair.master.try_clone_reader().unwrap();
        let started = Instant::now();
        let reader = thread::spawn(move || {
            read_output(reader, &publisher, |chunk| {
                count.fetch_add(chunk.len(), Ordering::Relaxed);
                None
            })
        });
        let blocked_write = BlockedWrite::of(&*pair.master);
        let pty = PtySession {
            input: InputQueue::start(pair.master.take_writer().unwrap()),
            killer: child.clone_killer(),
            generation: 0,
            pid: child.process_id(),
            master: Arc::new(Mutex::new(pair.master)),
            output,
        };
        Session { pty, child, messages, persisted, reader, blocked_write, started }
    }

    fn wait_until(mut done: impl FnMut() -> bool) {
        let start = Instant::now();
        while !done() {
            assert!(start.elapsed() < Duration::from_secs(30), "timed out");
            thread::sleep(Duration::from_millis(2));
        }
    }

    impl Session {
        /// Parses like a pane until the output ends: 8 MB/s, which is what xterm
        /// was measured at. Returns the messages, the bytes and the longest queue.
        fn parse_all(&self) -> (usize, usize, usize) {
            let (mut messages, mut bytes, mut longest) = (0, 0, 0);
            while !self.reader.is_finished() || bytes < self.persisted.load(Ordering::Relaxed) {
                let Ok(message) = self.messages.recv_timeout(Duration::from_millis(10)) else { continue };
                longest = longest.max(self.persisted.load(Ordering::Relaxed) - bytes);
                thread::sleep(Duration::from_nanos(message.len() as u64 * 125));
                messages += usize::from(!message.is_empty());
                bytes += message.len();
                self.pty.output.acknowledge(|_| true, bytes as u64, bytes as u64);
            }
            (messages, bytes, longest)
        }

        /// Waits until the program is stopped by a pane that parses nothing.
        fn wait_until_paused(&self) {
            wait_until(|| {
                self.pty.output.acknowledge(|_| true, 0, 0);
                self.persisted.load(Ordering::Relaxed) as u64 >= HIGH_WATERMARK
            });
        }
    }

    #[test]
    fn a_flood_is_grouped_and_slowed_to_what_the_pane_parses() {
        let mut session = start("yes 0123456789012345678901234567890123456789 | head -c 20000000");
        let (messages, bytes, longest) = session.parse_all();
        let intervals = session.started.elapsed().as_millis() / GROUP_INTERVAL.as_millis();
        assert!(session.child.wait().unwrap().success());
        assert_eq!(bytes, session.persisted.load(Ordering::Relaxed));
        assert!(bytes > 20_000_000);
        let most = intervals as usize + bytes / MAX_GROUP_BYTES + 2;
        assert!(messages <= most, "{messages} messages instead of at most {most}");
        assert!(longest < 600 * 1024, "{longest} bytes");
    }

    #[test]
    fn ctrl_c_reaches_a_program_whose_output_is_paused() {
        let mut session = start("exec yes");
        session.wait_until_paused();
        session.pty.input.push("\x03".into()).unwrap();
        wait_until(|| session.child.try_wait().unwrap().is_some());
        let (_, bytes, _) = session.parse_all();
        assert_eq!(bytes, session.persisted.load(Ordering::Relaxed), "what was read before the end still arrives");
        session.reader.join().unwrap();
    }

    #[test]
    fn a_paused_program_can_be_killed() {
        let mut session = start("exec yes");
        session.wait_until_paused();
        let output = session.pty.output.clone();
        close_session_detached(session.pty);
        wait_until(|| {
            output.acknowledge(|_| true, 0, 0);
            session.reader.is_finished()
        });
        session.child.wait().unwrap();
    }

    #[test]
    fn what_a_closed_program_still_prints_is_not_saved() {
        let mut session = start("trap 'echo bye; exit' HUP; echo ready; while :; do sleep 0.05; done");
        wait_until(|| session.persisted.load(Ordering::Relaxed) > 0);
        let saved = session.persisted.load(Ordering::Relaxed);
        close_session_detached(session.pty);
        session.child.wait().unwrap();
        session.reader.join().unwrap();
        assert_eq!(session.persisted.load(Ordering::Relaxed), saved);
    }

    #[test]
    fn a_new_page_lets_a_program_go_on_that_waited_for_the_old_one() {
        let mut session = start("exec yes");
        session.wait_until_paused();
        let (map, output) = (PtyMap::default(), session.pty.output.clone());
        map.lock().sessions.insert("s".into(), session.pty);
        map.detach_all();
        wait_until(|| {
            // Answers without progress, so that silence is not what releases it.
            output.acknowledge(|_| true, 0, 0);
            session.persisted.load(Ordering::Relaxed) as u64 > 4 * HIGH_WATERMARK
        });
        session.child.kill().unwrap();
        session.child.wait().unwrap();
        session.reader.join().unwrap();
    }

    #[test]
    fn input_nobody_reads_blocks_neither_the_caller_nor_the_end_of_the_session() {
        let mut session = start("stty raw -echo; echo ready; exec sleep 60");
        wait_until(|| session.persisted.load(Ordering::Relaxed) > 0);
        let start = Instant::now();
        session.pty.input.push("a".repeat(1_000_000)).unwrap();
        assert!(start.elapsed() < Duration::from_secs(30), "waited for the program");
        thread::sleep(Duration::from_millis(100));

        let input = std::mem::replace(&mut session.pty.input, InputQueue::start(Box::new(std::io::sink())));
        close_session_detached(session.pty);
        session.child.wait().unwrap();
        wait_until(|| session.reader.is_finished());
        session.blocked_write.release();
        wait_until(|| input.push("b".into()).is_err());
    }
}
