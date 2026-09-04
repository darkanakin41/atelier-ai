use crate::commands::ssh::{check_ssh_output, remote_path_arg, ssh_exec};
use crate::AppError;
use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;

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
        let Ok(out) = ssh_exec(host, &format!("cat {} 2>/dev/null", remote_path_arg(&path))).output()
        else { continue };
        if out.status.success() {
            let inc_content = String::from_utf8_lossy(&out.stdout).to_string();
            let inc_dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or(dir);
            targets.extend(collect_remote_makefile_targets(host, inc_dir, &inc_content, visited));
        }
    }
    targets
}

fn parse_npm_scripts(json: &serde_json::Value) -> Vec<NpmScript> {
    json.get("scripts")
        .and_then(|s| s.as_object())
        .map(|map| {
            let mut list: Vec<NpmScript> = map
                .iter()
                .map(|(name, cmd)| NpmScript {
                    name: name.clone(),
                    command: cmd.as_str().unwrap_or("").to_string(),
                })
                .collect();
            list.sort_by(|a, b| a.name.cmp(&b.name));
            list
        })
        .unwrap_or_default()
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
        .map(|v| parse_npm_scripts(&v))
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
    let f = remote_path_arg(folder);
    let cmd = format!(
        "pm=npm; [ -f {f}/pnpm-lock.yaml ] && pm=pnpm; [ -f {f}/yarn.lock ] && pm=yarn; echo \"$pm\"; cat {f}/package.json 2>/dev/null || echo '{{}}'"
    );
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut lines = stdout.lines();
    let package_manager = lines.next().unwrap_or("npm").trim().to_string();
    let json_str: String = lines.collect::<Vec<_>>().join("\n");

    let scripts = serde_json::from_str::<serde_json::Value>(&json_str)
        .ok()
        .map(|v| parse_npm_scripts(&v))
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
    let output = ssh_exec(host, &format!("cat {}/Makefile 2>/dev/null", remote_path_arg(folder)))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;

    let content = String::from_utf8_lossy(&output.stdout);
    let mut visited = HashSet::new();
    visited.insert(format!("{}/Makefile", folder.trim_end_matches('/')));
    let mut targets = collect_remote_makefile_targets(host, folder, &content, &mut visited);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makefile_targets_picks_real_targets_only() {
        let mk = "\
build: deps
\tgo build
test:
\tgo test
.PHONY: build test
%.o: %.c
\tcc -c
VAR = value
include other.mk
# comment: not a target
";
        assert_eq!(parse_makefile_targets(mk), vec!["build", "test"]);
    }

    #[test]
    fn makefile_targets_skips_indented_and_multiword() {
        // Recipe lines (tab/space-indented) and pattern/var lines are not targets.
        let mk = "  indented: x\nall foo: bar\ndeploy:\n";
        assert_eq!(parse_makefile_targets(mk), vec!["deploy"]);
    }

    #[test]
    fn include_paths_handles_all_directives_and_skips_dynamic() {
        let mk = "\
include a.mk b.mk
-include opt.mk
sinclude s.mk
include $(GEN).mk
include glob*.mk
";
        assert_eq!(
            parse_include_paths(mk),
            vec!["a.mk", "b.mk", "opt.mk", "s.mk"]
        );
    }

    #[test]
    fn npm_scripts_sorted_and_defaults_non_string_to_empty() {
        let v = serde_json::json!({ "scripts": { "test": "vitest", "build": "vite build", "weird": 3 } });
        let scripts = parse_npm_scripts(&v);
        let names: Vec<&str> = scripts.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["build", "test", "weird"]);
        assert_eq!(scripts[2].command, "");
    }

    #[test]
    fn npm_scripts_absent_yields_empty() {
        assert!(parse_npm_scripts(&serde_json::json!({})).is_empty());
    }
}
