use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::sync::Mutex;
use std::thread;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct PtySession {
    pub writer: Box<dyn Write + Send>,
    pub master: Box<dyn MasterPty + Send>,
    // Independent killer split off the child handle so we can terminate (and let
    // the reader thread reap) the process even while it sits in `child.wait()`.
    pub killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct PtyMap(pub Mutex<HashMap<String, PtySession>>);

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

#[tauri::command]
pub fn pty_start(
    app: AppHandle,
    state: State<'_, PtyMap>,
    args: PtyStartArgs,
    on_data: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    {
        let mut map = state.0.lock().unwrap_or_else(|e| e.into_inner());
        // Remove any stale session with the same ID (e.g. React StrictMode double-mount).
        // Spawning the close thread under the lock is fine — only the cheap removal
        // touches the map; the blocking ConPTY drop runs off-lock in the thread.
        if let Some(stale) = map.remove(&args.id) {
            close_session_detached(stale);
        }

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: args.rows,
                cols: args.cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;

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

        map.insert(
            args.id.clone(),
            PtySession {
                writer,
                master: pair.master,
                killer,
            },
        );

        let app_handle = app.clone();
        let id = args.id.clone();
        thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let mut log = log_writer;
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if let Some(ref mut w) = log {
                            let _ = w.write_all(&buf[..n]);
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
            let _ = app_handle.emit(
                "pty-exit",
                PtyExitPayload {
                    id: id.clone(),
                    exit_code,
                },
            );
        });
    }

    Ok(())
}

#[tauri::command]
pub fn pty_write(state: State<'_, PtyMap>, id: String, data: String) -> Result<(), String> {
    let mut map = state.0.lock().unwrap_or_else(|e| e.into_inner());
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
    let map = state.0.lock().unwrap_or_else(|e| e.into_inner());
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
        let mut map = state.0.lock().unwrap_or_else(|e| e.into_inner());
        map.remove(&id)
    };
    if let Some(session) = session {
        close_session_detached(session);
    }
}
