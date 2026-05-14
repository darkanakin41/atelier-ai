use crate::commands::ssh::ssh_command;
use crate::AppError;
use serde::Serialize;

#[derive(Serialize)]
pub struct FsEntry {
    pub name: String,
    pub is_dir: bool,
}

#[tauri::command]
pub fn local_read_dir(folder: String) -> Result<Vec<FsEntry>, AppError> {
    let mut entries: Vec<FsEntry> = std::fs::read_dir(&folder)
        .map_err(AppError::io)?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            Some(FsEntry { name, is_dir: e.path().is_dir() })
        })
        .collect();

    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
    Ok(entries)
}

fn remote_read_dir_blocking(host: &str, folder: &str) -> Result<Vec<FsEntry>, AppError> {
    let safe = folder.replace('\'', "'\\''");
    let cmd = format!(
        "find '{}' -maxdepth 1 -mindepth 1 -printf '%y\\t%f\\n' 2>/dev/null",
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
        .map_err(AppError::io)?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::ssh(if stderr.is_empty() {
            format!("ssh exited with status {}", output.status)
        } else {
            stderr
        }));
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
pub async fn remote_read_dir(host: String, folder: String) -> Result<Vec<FsEntry>, AppError> {
    tauri::async_runtime::spawn_blocking(move || remote_read_dir_blocking(&host, &folder))
        .await
        .map_err(AppError::io)?
}

const MAX_FILE_BYTES: u64 = 512 * 1024;

#[tauri::command]
pub fn local_read_file(path: String) -> Result<String, AppError> {
    let meta = std::fs::metadata(&path).map_err(AppError::io)?;
    if meta.len() > MAX_FILE_BYTES {
        return Err(AppError::io(format!("File too large ({} KB)", meta.len() / 1024)));
    }
    std::fs::read_to_string(&path).map_err(AppError::io)
}

fn remote_read_file_blocking(host: &str, path: &str) -> Result<String, AppError> {
    let safe = path.replace('\'', "'\\''");
    let output = ssh_command()
        .args([
            "-o", "ConnectTimeout=5",
            "-o", "BatchMode=no",
            host,
            &format!("cat '{}'", safe),
        ])
        .output()
        .map_err(AppError::io)?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::ssh(if stderr.is_empty() {
            format!("ssh exited with status {}", output.status)
        } else {
            stderr
        }));
    }
    if output.stdout.len() as u64 > MAX_FILE_BYTES {
        return Err(AppError::io(format!("File too large ({} KB)", output.stdout.len() / 1024)));
    }
    String::from_utf8(output.stdout).map_err(AppError::parse)
}

#[tauri::command]
pub async fn remote_read_file(host: String, path: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || remote_read_file_blocking(&host, &path))
        .await
        .map_err(AppError::io)?
}

#[tauri::command]
pub async fn write_text_file(path: String, content: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::write(&path, content.as_bytes()).map_err(AppError::io)
    })
    .await
    .map_err(AppError::io)?
}
