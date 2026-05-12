use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
use std::thread;
use tauri::{AppHandle, Emitter, Manager, State};

fn ssh_command() -> Command {
    let mut cmd = Command::new("ssh");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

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
    make_targets: Vec<String>,
    /// Shell executable used to run scripts (e.g. "pwsh.exe" or "sh")
    run_command: String,
    /// Args that precede the script invocation string
    run_args_prefix: Vec<String>,
}

fn parse_makefile_targets(content: &str) -> Vec<String> {
    content
        .lines()
        .filter_map(|line| {
            if line.starts_with(|c: char| c.is_whitespace() || c == '#') {
                return None;
            }
            let colon_pos = line.find(':')?;
            let target = line[..colon_pos].trim();
            if target.is_empty()
                || target.starts_with('.')
                || target.contains('%')
                || target.contains('$')
                || target.contains('=')
                || target.contains(' ')
            {
                return None;
            }
            Some(target.to_string())
        })
        .collect()
}

fn parse_include_paths(content: &str) -> Vec<String> {
    let mut paths = Vec::new();
    for line in content.lines() {
        let trimmed = line.trim_start();
        let rest = if let Some(r) = trimmed.strip_prefix("include ") { r }
                   else if let Some(r) = trimmed.strip_prefix("-include ") { r }
                   else if let Some(r) = trimmed.strip_prefix("sinclude ") { r }
                   else { continue };
        for token in rest.split_whitespace() {
            // Skip variable expansions and globs — can't resolve without running make
            if !token.contains('$') && !token.contains('*') && !token.contains('?') {
                paths.push(token.to_string());
            }
        }
    }
    paths
}

fn collect_local_makefile_targets(path: &Path, visited: &mut HashSet<std::path::PathBuf>) -> Vec<String> {
    let Ok(canon) = path.canonicalize() else { return vec![] };
    if !visited.insert(canon) { return vec![] }
    let Ok(content) = std::fs::read_to_string(path) else { return vec![] };
    let dir = path.parent().unwrap_or(Path::new("."));
    let mut targets = parse_makefile_targets(&content);
    for inc in parse_include_paths(&content) {
        targets.extend(collect_local_makefile_targets(&dir.join(&inc), visited));
    }
    targets
}

fn collect_remote_makefile_targets(
    host: &str,
    dir: &str,
    content: &str,
    visited: &mut HashSet<String>,
) -> Vec<String> {
    let mut targets = parse_makefile_targets(content);
    for inc in parse_include_paths(content) {
        let path = if inc.starts_with('/') {
            inc.clone()
        } else {
            format!("{}/{}", dir.trim_end_matches('/'), inc)
        };
        if !visited.insert(path.clone()) {
            continue;
        }
        let safe = path.replace('\'', "'\\''");
        let Ok(out) = ssh_command()
            .args(["-o", "ConnectTimeout=5", "-o", "BatchMode=no",
                   "-o", "StrictHostKeyChecking=accept-new", host,
                   &format!("cat '{}' 2>/dev/null", safe)])
            .output()
        else { continue };
        if out.status.success() {
            let inc_content = String::from_utf8_lossy(&out.stdout).to_string();
            let inc_dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or(dir);
            targets.extend(collect_remote_makefile_targets(host, inc_dir, &inc_content, visited));
        }
    }
    targets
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

    let mut visited = HashSet::new();
    let mut make_targets = collect_local_makefile_targets(&path.join("Makefile"), &mut visited);
    make_targets.sort();
    make_targets.dedup();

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
        make_targets,
        run_command,
        run_args_prefix,
    }
}

fn read_remote_workspace_tools_blocking(host: &str, folder: &str) -> Result<WorkspaceTools, String> {
    let safe_folder = folder.replace('\'', "'\\''");
    let remote_cmd = format!(
        "pm=npm; [ -f '{f}/pnpm-lock.yaml' ] && pm=pnpm; [ -f '{f}/yarn.lock' ] && pm=yarn; echo \"$pm\"; cat '{f}/package.json' 2>/dev/null || echo '{{}}'; printf '\\n---MAKEFILE---\\n'; cat '{f}/Makefile' 2>/dev/null; true",
        f = safe_folder
    );

    let output = ssh_command()
        .args([
            "-o", "ConnectTimeout=5",
            "-o", "BatchMode=no",
            "-o", "StrictHostKeyChecking=accept-new",
            host,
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

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut parts = stdout.splitn(2, "\n---MAKEFILE---\n");
    let first_part = parts.next().unwrap_or("");
    let makefile_content = parts.next().unwrap_or("");

    let mut first_lines = first_part.lines();
    let package_manager = first_lines.next().unwrap_or("npm").trim().to_string();
    let json_str: String = first_lines.collect::<Vec<_>>().join("\n");

    let npm_scripts = serde_json::from_str::<serde_json::Value>(&json_str)
        .ok()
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

    let mut mk_visited = HashSet::new();
    mk_visited.insert(format!("{}/Makefile", folder.trim_end_matches('/')));
    let mut make_targets = collect_remote_makefile_targets(host, &safe_folder, makefile_content, &mut mk_visited);
    make_targets.sort();
    make_targets.dedup();

    Ok(WorkspaceTools {
        package_manager,
        npm_scripts,
        make_targets,
        run_command: String::new(),
        run_args_prefix: vec![],
    })
}

#[tauri::command]
async fn read_remote_workspace_tools(host: String, folder: String) -> Result<WorkspaceTools, String> {
    tauri::async_runtime::spawn_blocking(move || read_remote_workspace_tools_blocking(&host, &folder))
        .await
        .map_err(|e| e.to_string())?
}

// ── JetBrains opener ─────────────────────────────────────────────────────────


fn toolbox_scripts_dir() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var("LOCALAPPDATA").ok().map(|d| {
            std::path::PathBuf::from(d)
                .join("JetBrains").join("Toolbox").join("scripts")
        })
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var("HOME").ok().map(|h| {
            std::path::PathBuf::from(h)
                .join("Library").join("Application Support")
                .join("JetBrains").join("Toolbox").join("scripts")
        })
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::env::var("HOME").ok().map(|h| {
            std::path::PathBuf::from(h)
                .join(".local").join("share")
                .join("JetBrains").join("Toolbox").join("scripts")
        })
    }
}

fn launch_jetbrains_local(folder: &str) -> bool {
    const IDES: &[&str] = &["idea", "webstorm", "goland", "phpstorm", "pycharm", "clion", "rider"];

    // Check Toolbox scripts directory first — avoids needing the dir in PATH
    if let Some(scripts_dir) = toolbox_scripts_dir() {
        for &name in IDES {
            #[cfg(target_os = "windows")]
            let script = scripts_dir.join(format!("{}.cmd", name));
            #[cfg(not(target_os = "windows"))]
            let script = scripts_dir.join(name);

            if script.exists() {
                #[cfg(target_os = "windows")]
                let ok = {
                    use std::os::windows::process::CommandExt;
                    std::process::Command::new("cmd")
                        .args(["/C", &script.to_string_lossy().into_owned()])
                        .arg(folder)
                        .creation_flags(0x08000000)
                        .spawn()
                        .is_ok()
                };
                #[cfg(not(target_os = "windows"))]
                let ok = std::process::Command::new(&script).arg(folder).spawn().is_ok();

                if ok { return true; }
            }
        }
    }

    // Fall back to any launcher already on PATH
    for &name in IDES {
        let mut cmd = std::process::Command::new(name);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        if cmd.arg(folder).spawn().is_ok() {
            return true;
        }
    }

    false
}


fn launch_gateway_app() -> bool {
    if let Some(scripts_dir) = toolbox_scripts_dir() {
        #[cfg(target_os = "windows")]
        let script = scripts_dir.join("gateway.cmd");
        #[cfg(not(target_os = "windows"))]
        let script = scripts_dir.join("gateway");

        if script.exists() {
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                if std::process::Command::new("cmd")
                    .args(["/C", &script.to_string_lossy().into_owned()])
                    .creation_flags(0x08000000)
                    .spawn()
                    .is_ok()
                {
                    return true;
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                if std::process::Command::new(&script).spawn().is_ok() {
                    return true;
                }
            }
        }
    }

    let mut cmd = std::process::Command::new("gateway");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.spawn().is_ok()
}

#[tauri::command]
fn open_in_jetbrains(_app: AppHandle, folder: String, remote_host: Option<String>) -> Result<(), String> {
    if remote_host.is_some() {
        if !launch_gateway_app() {
            return Err(
                "JetBrains Gateway not found. Install it via JetBrains Toolbox.".to_string()
            );
        }
    } else if !launch_jetbrains_local(&folder) {
        return Err(
            "No JetBrains IDE found. Install a JetBrains IDE via Toolbox or ensure its launcher is on your PATH.".to_string()
        );
    }
    Ok(())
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

    let output = ssh_command()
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
            read_workspace_tools, read_remote_workspace_tools,
            open_in_jetbrains
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
