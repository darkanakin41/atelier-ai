use crate::commands::osc::{OscEvent, OscScanner};
use crate::commands::pending_registry::{reap_if, start_or_reject, stop_or_mark_pending, StartOutcome};
use crate::commands::scrollback::{append_bytes_blocking, close_blocking, ScrollbackLocks};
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
    // rather than the one captured when the child was spawned.
    pub channel: Arc<Mutex<Channel<InvokeResponseBody>>>,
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
/// (used to replace its channel) and report true; otherwise report false so the
/// caller falls back to `pty_start`. Generic over the stored value so the
/// lookup/swap contract is unit-testable without a real PtySession/Channel.
fn attach_if_present<V>(sessions: &HashMap<String, V>, id: &str, swap: impl FnOnce(&V)) -> bool {
    match sessions.get(id) {
        Some(v) => {
            swap(v);
            true
        }
        None => false,
    }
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
    for (k, v) in &args.env {
        cmd.env(k, v);
    }

    let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let pid = child.process_id();
    let killer = child.clone_killer();

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
    let channel = Arc::new(Mutex::new(on_data));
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
                    if let Some(sb_id) = scrollback_id.as_deref() {
                        let locks = app_handle.state::<ScrollbackLocks>();
                        let _ = append_bytes_blocking(&app_handle, &locks, sb_id, &buf[..n]);
                    }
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
                    let ch = reader_channel.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = ch.send(InvokeResponseBody::Raw(buf[..n].to_vec()));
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
// whatever channel is current. Returns false (not an error) when no live
// session exists for `id`, so the caller falls back to `pty_start`.
#[tauri::command]
pub fn pty_attach(
    state: State<'_, PtyMap>,
    id: String,
    on_data: Channel<InvokeResponseBody>,
) -> Result<bool, String> {
    let inner = state.lock();
    Ok(attach_if_present(&inner.sessions, &id, |session| {
        let mut ch = session.channel.lock().unwrap_or_else(|e| e.into_inner());
        *ch = on_data;
    }))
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

    // pty_attach against a live id runs its channel swap and reports true; once
    // the reader thread has self-reaped that id (child exited), a later attach
    // for the same id finds nothing and reports false — no stale entry, no
    // panic — so the caller falls back to pty_start.
    #[test]
    fn attach_swaps_on_live_id_then_reports_missing_after_self_reap() {
        use std::cell::Cell;
        let mut sessions: HashMap<String, Cell<u64>> = HashMap::new();
        sessions.insert("a".to_string(), Cell::new(1));

        let swapped = attach_if_present(&sessions, "a", |cell| cell.set(2));
        assert!(swapped);
        assert_eq!(sessions.get("a").unwrap().get(), 2);

        // Reader thread's self-reap removes the live instance.
        assert!(reap_if(&mut sessions, "a", |_| true));

        let swapped_again = attach_if_present(&sessions, "a", |cell| cell.set(3));
        assert!(!swapped_again);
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
}
