use crate::commands::ssh::ssh_command;
use crate::AppError;
use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;
use std::process::Command;

fn git_command() -> Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new(windows_git_path());
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd
    }
    #[cfg(not(target_os = "windows"))]
    {
        Command::new("git")
    }
}

// Git for Windows puts a tiny launcher (`<root>\cmd\git.exe`, `<root>\bin\git.exe`)
// on PATH. That launcher re-spawns the real git as a child; because we give the
// launcher CREATE_NO_WINDOW it has no console, so Windows hands the grandchild a
// fresh console window — a flash CREATE_NO_WINDOW can't suppress. Resolve the real
// binary at `<root>\mingw64\bin\git.exe` and run it directly so the flag applies to
// the only process. Falls back to the launcher (or bare `git`) when that layout is
// absent. Resolved once: git_command() fires on every file-watch refresh.
#[cfg(target_os = "windows")]
fn windows_git_path() -> &'static std::path::Path {
    use std::path::PathBuf;
    use std::sync::OnceLock;
    static GIT: OnceLock<PathBuf> = OnceLock::new();
    GIT.get_or_init(|| {
        find_on_path("git.exe")
            .map(|launcher| real_git_for(&launcher).filter(|p| p.is_file()).unwrap_or(launcher))
            .unwrap_or_else(|| PathBuf::from("git"))
    })
}

#[cfg(target_os = "windows")]
fn find_on_path(exe: &str) -> Option<std::path::PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(exe))
        .find(|c| c.is_file())
}

#[cfg(target_os = "windows")]
fn real_git_for(launcher: &Path) -> Option<std::path::PathBuf> {
    let root = launcher.parent()?.parent()?;
    Some(root.join("mingw64").join("bin").join("git.exe"))
}

#[derive(Serialize)]
pub struct NpmScript {
    pub name: String,
    pub command: String,
}

#[derive(Serialize)]
pub struct NpmScriptsResult {
    pub package_manager: String,
    pub scripts: Vec<NpmScript>,
}

#[derive(Serialize)]
pub struct RunConfig {
    pub run_command: String,
    pub run_args_prefix: Vec<String>,
}

// ── Makefile helpers ────────────────────────────────────────────────────────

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

// ── Commands ────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn read_run_config() -> RunConfig {
    #[cfg(target_os = "windows")]
    { return RunConfig {
        run_command: "pwsh.exe".to_string(),
        run_args_prefix: vec!["-NoLogo".to_string(), "-NoProfile".to_string(), "-Command".to_string()],
    }; }
    #[cfg(not(target_os = "windows"))]
    { return RunConfig {
        run_command: "sh".to_string(),
        run_args_prefix: vec!["-c".to_string()],
    }; }
}

fn read_npm_scripts_blocking(folder: &str) -> NpmScriptsResult {
    let path = Path::new(folder);
    let package_manager = if path.join("pnpm-lock.yaml").exists() { "pnpm" }
        else if path.join("yarn.lock").exists() { "yarn" }
        else { "npm" }.to_string();

    let scripts = std::fs::read_to_string(path.join("package.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("scripts").and_then(|s| s.as_object()).cloned())
        .map(|map| {
            let mut list: Vec<NpmScript> = map.iter()
                .map(|(name, cmd)| NpmScript {
                    name: name.clone(),
                    command: cmd.as_str().unwrap_or("").to_string(),
                })
                .collect();
            list.sort_by(|a, b| a.name.cmp(&b.name));
            list
        })
        .unwrap_or_default();

    NpmScriptsResult { package_manager, scripts }
}

#[tauri::command]
pub async fn read_npm_scripts(folder: String) -> NpmScriptsResult {
    tauri::async_runtime::spawn_blocking(move || read_npm_scripts_blocking(&folder))
        .await
        .unwrap_or_else(|_| NpmScriptsResult { package_manager: "npm".to_string(), scripts: vec![] })
}

#[tauri::command]
pub async fn read_make_targets(folder: String) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut visited = HashSet::new();
        let mut targets = collect_local_makefile_targets(
            &Path::new(&folder).join("Makefile"),
            &mut visited,
        );
        targets.sort();
        targets.dedup();
        targets
    })
    .await
    .unwrap_or_default()
}

fn read_remote_npm_scripts_blocking(host: &str, folder: &str) -> Result<NpmScriptsResult, AppError> {
    let safe = folder.replace('\'', "'\\''");
    let cmd = format!(
        "pm=npm; [ -f '{f}/pnpm-lock.yaml' ] && pm=pnpm; [ -f '{f}/yarn.lock' ] && pm=yarn; echo \"$pm\"; cat '{f}/package.json' 2>/dev/null || echo '{{}}'",
        f = safe
    );
    let output = ssh_command()
        .args(["-o", "ConnectTimeout=5", "-o", "BatchMode=no",
               "-o", "StrictHostKeyChecking=accept-new", host, &cmd])
        .output()
        .map_err(AppError::io)?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::ssh(if stderr.is_empty() {
            format!("ssh exited with status {}", output.status)
        } else { stderr }));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut lines = stdout.lines();
    let package_manager = lines.next().unwrap_or("npm").trim().to_string();
    let json_str: String = lines.collect::<Vec<_>>().join("\n");

    let scripts = serde_json::from_str::<serde_json::Value>(&json_str)
        .ok()
        .and_then(|v| v.get("scripts").and_then(|s| s.as_object()).cloned())
        .map(|map| {
            let mut list: Vec<NpmScript> = map.iter()
                .map(|(name, cmd)| NpmScript {
                    name: name.clone(),
                    command: cmd.as_str().unwrap_or("").to_string(),
                })
                .collect();
            list.sort_by(|a, b| a.name.cmp(&b.name));
            list
        })
        .unwrap_or_default();

    Ok(NpmScriptsResult { package_manager, scripts })
}

#[tauri::command]
pub async fn read_remote_npm_scripts(host: String, folder: String) -> Result<NpmScriptsResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_npm_scripts_blocking(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn read_remote_make_targets_blocking(host: &str, folder: &str) -> Result<Vec<String>, AppError> {
    let safe = folder.replace('\'', "'\\''");
    let output = ssh_command()
        .args(["-o", "ConnectTimeout=5", "-o", "BatchMode=no",
               "-o", "StrictHostKeyChecking=accept-new",
               host, &format!("cat '{}/Makefile' 2>/dev/null", safe)])
        .output()
        .map_err(AppError::io)?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::ssh(if stderr.is_empty() {
            format!("ssh exited with status {}", output.status)
        } else { stderr }));
    }

    let content = String::from_utf8_lossy(&output.stdout);
    let mut visited = HashSet::new();
    visited.insert(format!("{}/Makefile", folder.trim_end_matches('/')));
    let mut targets = collect_remote_makefile_targets(host, &safe, &content, &mut visited);
    targets.sort();
    targets.dedup();
    Ok(targets)
}

#[tauri::command]
pub async fn read_remote_make_targets(host: String, folder: String) -> Result<Vec<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_make_targets_blocking(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn read_git_diff_blocking(folder: &str) -> String {
    git_command()
        .args(["-C", folder, "diff", "HEAD"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn read_git_diff(folder: String) -> String {
    tauri::async_runtime::spawn_blocking(move || read_git_diff_blocking(&folder))
        .await
        .unwrap_or_default()
}

fn read_remote_git_diff_inner(host: &str, folder: &str) -> Result<String, AppError> {
    let safe = folder.replace('\'', "'\\''");
    let output = ssh_command()
        .args([
            "-o", "ConnectTimeout=5",
            "-o", "BatchMode=no",
            "-o", "StrictHostKeyChecking=accept-new",
            host,
            &format!("git -C '{}' diff HEAD 2>/dev/null", safe),
        ])
        .output()
        .map_err(AppError::io)?;
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

#[tauri::command]
pub async fn read_remote_git_diff(host: String, folder: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_diff_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn parse_git_status(output: &[u8]) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    for line in String::from_utf8_lossy(output).lines() {
        if line.len() < 4 { continue; }
        let x = &line[0..1];
        let y = &line[1..2];
        let path = line[3..].trim();
        let file_path = if let Some(pos) = path.find(" -> ") {
            path[pos + 4..].to_string()
        } else {
            path.to_string()
        };
        let status = if x != " " { x } else { y };
        map.insert(file_path, status.to_string());
    }
    map
}

fn read_git_status_blocking(folder: &str) -> std::collections::HashMap<String, String> {
    git_command()
        .args(["-C", folder, "status", "--porcelain"])
        .output()
        .ok()
        .map(|o| parse_git_status(&o.stdout))
        .unwrap_or_default()
}

#[tauri::command]
pub async fn read_git_status(folder: String) -> std::collections::HashMap<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_git_status_blocking(&folder))
        .await
        .unwrap_or_default()
}

fn read_remote_git_status_inner(host: &str, folder: &str) -> Result<std::collections::HashMap<String, String>, AppError> {
    let safe = folder.replace('\'', "'\\''");
    let output = ssh_command()
        .args([
            "-o", "ConnectTimeout=5",
            "-o", "BatchMode=no",
            "-o", "StrictHostKeyChecking=accept-new",
            host,
            &format!("git -C '{}' status --porcelain 2>/dev/null", safe),
        ])
        .output()
        .map_err(AppError::io)?;
    Ok(parse_git_status(&output.stdout))
}

#[tauri::command]
pub async fn read_remote_git_status(host: String, folder: String) -> Result<std::collections::HashMap<String, String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_status_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    #[test]
    fn maps_cmd_launcher_to_real_binary() {
        let launcher = Path::new(r"D:\Program Files\Git\cmd\git.exe");
        assert_eq!(
            real_git_for(launcher),
            Some(PathBuf::from(r"D:\Program Files\Git\mingw64\bin\git.exe"))
        );
    }

    #[test]
    fn maps_bin_launcher_to_real_binary() {
        let launcher = Path::new(r"C:\Git\bin\git.exe");
        assert_eq!(
            real_git_for(launcher),
            Some(PathBuf::from(r"C:\Git\mingw64\bin\git.exe"))
        );
    }

    #[test]
    fn returns_none_without_two_ancestors() {
        assert_eq!(real_git_for(Path::new("git.exe")), None);
    }
}
