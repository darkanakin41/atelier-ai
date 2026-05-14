use serde::Serialize;
use std::path::Path;
use std::process::Command;

pub fn ssh_command() -> Command {
    let mut cmd = Command::new("ssh");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

#[derive(Serialize)]
pub struct SshHost {
    pub alias: String,
    pub hostname: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
}

#[tauri::command]
pub fn read_ssh_hosts() -> Vec<SshHost> {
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
pub fn remote_ls(host: String, path: String) -> Result<Vec<String>, String> {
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
