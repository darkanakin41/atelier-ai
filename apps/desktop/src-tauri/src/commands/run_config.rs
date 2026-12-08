use crate::commands::ssh::{check_ssh_output, remote_path_arg, ssh_exec};
use crate::AppError;
use serde::Serialize;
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

#[cfg(test)]
mod tests {
    use super::*;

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
