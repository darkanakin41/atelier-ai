use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
use std::thread;
use tauri::{AppHandle, Emitter, Manager, State};

struct PtySession {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
}

#[derive(Default)]
struct PtyMap(Mutex<HashMap<String, PtySession>>);

#[derive(Deserialize)]
struct PtyStartArgs {
    id: String,
    command: String,
    args: Vec<String>,
    cwd: Option<String>,
    rows: u16,
    cols: u16,
}

#[derive(Serialize, Clone)]
struct PtyDataPayload {
    id: String,
    data: String,
}

#[derive(Serialize, Clone)]
struct PtyExitPayload {
    id: String,
    exit_code: Option<i64>,
}

#[tauri::command]
fn pty_start(
    app: AppHandle,
    state: State<'_, PtyMap>,
    args: PtyStartArgs,
) -> Result<(), String> {
    {
        let mut map = state.0.lock().unwrap();
        if map.contains_key(&args.id) {
            return Err(format!("session {} already exists", args.id));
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

        let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

        map.insert(
            args.id.clone(),
            PtySession {
                writer,
                master: pair.master,
            },
        );

        let app_handle = app.clone();
        let id = args.id.clone();
        thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let text = String::from_utf8_lossy(&buf[..n]).to_string();
                        let _ = app_handle.emit(
                            "pty-data",
                            PtyDataPayload {
                                id: id.clone(),
                                data: text,
                            },
                        );
                    }
                    Err(_) => break,
                }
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
fn pty_write(state: State<'_, PtyMap>, id: String, data: String) -> Result<(), String> {
    let mut map = state.0.lock().unwrap();
    if let Some(session) = map.get_mut(&id) {
        session
            .writer
            .write_all(data.as_bytes())
            .map_err(|e| e.to_string())?;
        session.writer.flush().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn pty_resize(
    state: State<'_, PtyMap>,
    id: String,
    rows: u16,
    cols: u16,
) -> Result<(), String> {
    let map = state.0.lock().unwrap();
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
fn pty_kill(state: State<'_, PtyMap>, id: String) {
    state.0.lock().unwrap().remove(&id);
}

// ── Workspace tools ──────────────────────────────────────────────────────────

#[derive(Serialize)]
struct NpmScript {
    name: String,
    command: String,
}

#[derive(Serialize)]
struct WorkspaceTools {
    package_manager: String,
    npm_scripts: Vec<NpmScript>,
    /// Shell executable used to run scripts (e.g. "pwsh.exe" or "sh")
    run_command: String,
    /// Args that precede the script invocation string
    run_args_prefix: Vec<String>,
}

#[tauri::command]
fn read_workspace_tools(folder: String) -> WorkspaceTools {
    let path = Path::new(&folder);

    let package_manager = if path.join("pnpm-lock.yaml").exists() {
        "pnpm"
    } else if path.join("yarn.lock").exists() {
        "yarn"
    } else {
        "npm"
    }
    .to_string();

    let npm_scripts = std::fs::read_to_string(path.join("package.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("scripts").and_then(|s| s.as_object()).cloned())
        .map(|scripts| {
            let mut list: Vec<NpmScript> = scripts
                .iter()
                .map(|(name, cmd)| NpmScript {
                    name: name.clone(),
                    command: cmd.as_str().unwrap_or("").to_string(),
                })
                .collect();
            list.sort_by(|a, b| a.name.cmp(&b.name));
            list
        })
        .unwrap_or_default();

    #[cfg(target_os = "windows")]
    let (run_command, run_args_prefix) = (
        "pwsh.exe".to_string(),
        vec![
            "-NoLogo".to_string(),
            "-NoProfile".to_string(),
            "-Command".to_string(),
        ],
    );
    #[cfg(not(target_os = "windows"))]
    let (run_command, run_args_prefix) = ("sh".to_string(), vec!["-c".to_string()]);

    WorkspaceTools {
        package_manager,
        npm_scripts,
        run_command,
        run_args_prefix,
    }
}

// ── SSH helpers ──────────────────────────────────────────────────────────────

#[derive(Serialize)]
struct SshHost {
    alias: String,
    hostname: Option<String>,
    user: Option<String>,
    port: Option<u16>,
}

#[tauri::command]
fn read_ssh_hosts() -> Vec<SshHost> {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    let config_path = Path::new(&home).join(".ssh").join("config");

    let Ok(content) = std::fs::read_to_string(&config_path) else {
        return vec![];
    };

    let mut hosts: Vec<SshHost> = Vec::new();
    let mut current: Option<SshHost> = None;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }

        let (key, value) = match line.split_once(|c: char| c.is_whitespace()) {
            Some(pair) => (pair.0.to_lowercase(), pair.1.trim().to_string()),
            None => continue,
        };

        if key == "host" {
            if let Some(prev) = current.take() {
                hosts.push(prev);
            }
            // Skip wildcards
            if value.contains('*') || value.contains('!') {
                current = None;
            } else {
                current = Some(SshHost {
                    alias: value,
                    hostname: None,
                    user: None,
                    port: None,
                });
            }
        } else if let Some(ref mut host) = current {
            match key.as_str() {
                "hostname" => host.hostname = Some(value),
                "user" => host.user = Some(value),
                "port" => host.port = value.parse().ok(),
                _ => {}
            }
        }
    }
    if let Some(last) = current {
        hosts.push(last);
    }

    hosts
}

#[tauri::command]
fn remote_ls(host: String, path: String) -> Result<Vec<String>, String> {
    // List immediate subdirectories on the remote host via SSH.
    // Uses ConnectTimeout so the call doesn't hang indefinitely.
    let remote_cmd = format!(
        "find '{}' -maxdepth 1 -mindepth 1 -type d -printf '%P\\n' 2>/dev/null | sort",
        path.replace('\'', "'\\''")
    );

    let output = Command::new("ssh")
        .args([
            "-o", "ConnectTimeout=5",
            "-o", "BatchMode=no",
            "-o", "StrictHostKeyChecking=accept-new",
            &host,
            &remote_cmd,
        ])
        .output()
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("ssh exited with status {}", output.status)
        } else {
            stderr
        });
    }

    let dirs = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter(|l| !l.is_empty())
        .map(String::from)
        .collect();

    Ok(dirs)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .setup(|app| {
            app.manage(PtyMap::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pty_start, pty_write, pty_resize, pty_kill,
            read_ssh_hosts, remote_ls,
            read_workspace_tools
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
