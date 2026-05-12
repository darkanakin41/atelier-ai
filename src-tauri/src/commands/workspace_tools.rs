use crate::commands::ssh::ssh_command;
use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;

#[derive(Serialize)]
pub struct NpmScript {
    pub name: String,
    pub command: String,
}

#[derive(Serialize)]
pub struct WorkspaceTools {
    pub package_manager: String,
    pub npm_scripts: Vec<NpmScript>,
    pub make_targets: Vec<String>,
    /// Shell executable used to run scripts (e.g. "pwsh.exe" or "sh")
    pub run_command: String,
    /// Args that precede the script invocation string
    pub run_args_prefix: Vec<String>,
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
pub fn read_workspace_tools(folder: String) -> WorkspaceTools {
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
pub async fn read_remote_workspace_tools(host: String, folder: String) -> Result<WorkspaceTools, String> {
    tauri::async_runtime::spawn_blocking(move || read_remote_workspace_tools_blocking(&host, &folder))
        .await
        .map_err(|e| e.to_string())?
}
