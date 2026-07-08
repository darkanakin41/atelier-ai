use crate::commands::osc::{OscEvent, OscScanner};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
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
    pub writer: Box<dyn Write + Send>,
    pub master: Box<dyn MasterPty + Send>,
    // Independent killer split off the child handle so we can terminate (and let
    // the reader thread reap) the process even while it sits in `child.wait()`.
    pub killer: Box<dyn ChildKiller + Send + Sync>,
    pub generation: u64,
}

#[derive(Default)]
pub struct PtyMap(pub Mutex<HashMap<String, PtySession>>);

impl PtyMap {
    // Recover from a poisoned lock rather than propagate the panic: a panic in one
    // PTY command must not wedge every other pane's session ops.
    fn lock(&self) -> MutexGuard<'_, HashMap<String, PtySession>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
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

#[derive(Deserialize)]
pub(crate) struct PtyStartArgs {
    id: String,
    command: String,
    args: Vec<String>,
    cwd: Option<String>,
    rows: u16,
    cols: u16,
    #[serde(default)]
    env: HashMap<String, String>,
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
        let mut map = state.lock();
        if let Some(stale) = map.remove(&args.id) {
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
    for arg in &args.args {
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

    let killer = child.clone_killer();

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let log_writer: Option<BufWriter<File>> = app
        .path()
        .app_log_dir()
        .ok()
        .and_then(|dir| fs::create_dir_all(&dir).ok().map(|_| dir))
        .and_then(|dir| File::create(dir.join(format!("{}.log", args.id))).ok())
        .map(BufWriter::new);

    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);

    // If a concurrent pty_start for the same id won the race, insert returns the
    // displaced session — close it off-lock so it isn't leaked.
    {
        let mut map = state.lock();
        if let Some(prev) = map.insert(
            args.id.clone(),
            PtySession {
                writer,
                master: pair.master,
                killer,
                generation,
            },
        ) {
            close_session_detached(prev);
        }
    }

    let app_handle = app.clone();
    let id = args.id.clone();
    thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut log = log_writer;
        let mut osc_scanner = OscScanner::new(is_remote);
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if let Some(ref mut w) = log {
                        let _ = w.write_all(&buf[..n]);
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
                    // Forward raw bytes over the per-session channel — no UTF-8
                    // decode here, so multi-byte chars split across reads stay
                    // intact for xterm's streaming decoder to reassemble.
                    let _ = on_data.send(InvokeResponseBody::Raw(buf[..n].to_vec()));
                }
                Err(_) => break,
            }
        }
        if let Some(mut w) = log {
            let _ = w.flush();
        }
        let exit_code = child.wait().map(|s| s.exit_code() as i64).ok();

        // Report the exit only if this instance is still the live session for `id`.
        // Three cases collapse to one check: entry present with our generation = live
        // (emit); entry absent = killed via pty_kill (suppress); entry present with a
        // newer generation = replaced by a restart (suppress). Suppressing matters
        // because pty-exit is keyed only by id, so a stale exit would otherwise be
        // attributed to the live session and the frontend would kill it.
        let is_live = {
            let map = app_handle.state::<PtyMap>();
            let map = map.lock();
            map.get(&id).is_some_and(|s| s.generation == generation)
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

#[tauri::command]
pub fn pty_write(state: State<'_, PtyMap>, id: String, data: String) -> Result<(), String> {
    let mut map = state.lock();
    let session = map
        .get_mut(&id)
        .ok_or_else(|| format!("no pty session: {id}"))?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())?;
    session.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(
    state: State<'_, PtyMap>,
    id: String,
    rows: u16,
    cols: u16,
) -> Result<(), String> {
    let map = state.lock();
    if let Some(session) = map.get(&id) {
        session
            .master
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
    // other panes or the IPC worker thread.
    let session = {
        let mut map = state.lock();
        map.remove(&id)
    };
    if let Some(session) = session {
        close_session_detached(session);
    }
}
