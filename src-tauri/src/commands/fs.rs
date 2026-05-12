use crate::commands::ssh::ssh_command;
use serde::Serialize;

#[derive(Serialize)]
pub struct FsEntry {
    pub name: String,
    pub is_dir: bool,
}

#[tauri::command]
pub fn local_read_dir(folder: String) -> Result<Vec<FsEntry>, String> {
    let mut entries: Vec<FsEntry> = std::fs::read_dir(&folder)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                return None;
            }
            Some(FsEntry { name, is_dir: e.path().is_dir() })
        })
        .collect();

    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
    Ok(entries)
}

fn remote_read_dir_blocking(host: &str, folder: &str) -> Result<Vec<FsEntry>, String> {
    let safe = folder.replace('\'', "'\\''");
    let cmd = format!(
        "find '{}' -maxdepth 1 -mindepth 1 ! -name '.*' -printf '%y\\t%f\\n' 2>/dev/null",
        safe
    );

    let output = ssh_command()
        .args([
            "-o", "ConnectTimeout=5",
            "-o", "BatchMode=no",
            "-o", "StrictHostKeyChecking=accept-new",
            host,
            &cmd,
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

    let mut entries: Vec<FsEntry> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let (kind, name) = line.split_once('\t')?;
            Some(FsEntry { name: name.to_string(), is_dir: kind == "d" })
        })
        .collect();

    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
    Ok(entries)
}

#[tauri::command]
pub async fn remote_read_dir(host: String, folder: String) -> Result<Vec<FsEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || remote_read_dir_blocking(&host, &folder))
        .await
        .map_err(|e| e.to_string())?
}
