use crate::commands::ssh::{check_ssh_output, ssh_exec};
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

    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;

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
    std::fs::read_to_string(&path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::InvalidData {
            AppError::parse("not a valid UTF-8 text file")
        } else {
            AppError::io(e)
        }
    })
}

fn remote_read_file_blocking(host: &str, path: &str) -> Result<String, AppError> {
    let safe = path.replace('\'', "'\\''");
    let output = ssh_exec(host, &format!("cat '{}'", safe))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    if output.stdout.len() as u64 > MAX_FILE_BYTES {
        return Err(AppError::io(format!("File too large ({} KB)", output.stdout.len() / 1024)));
    }
    String::from_utf8(output.stdout).map_err(|_| AppError::parse("not a valid UTF-8 text file"))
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

fn ensure_gitignore_entry(folder: &std::path::Path, entry: &str) -> std::io::Result<()> {
    let gitignore = folder.join(".gitignore");
    let mut existing = std::fs::read_to_string(&gitignore).unwrap_or_default();
    if existing.lines().any(|line| line.trim() == entry) {
        return Ok(());
    }
    if !existing.is_empty() && !existing.ends_with('\n') {
        existing.push('\n');
    }
    existing.push_str(entry);
    existing.push('\n');
    std::fs::write(&gitignore, existing)
}

// rel_path must stay inside the workspace folder: reject absolute paths and `..`.
fn rel_escapes(rel: &std::path::Path) -> bool {
    rel.is_absolute()
        || rel.components().any(|c| {
            matches!(
                c,
                std::path::Component::ParentDir
                    | std::path::Component::RootDir
                    | std::path::Component::Prefix(_)
            )
        })
}

#[tauri::command]
pub async fn write_ticket_file(folder: String, rel_path: String, content: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = std::path::Path::new(&folder);
        let rel = std::path::Path::new(&rel_path);
        if rel_escapes(rel) {
            return Err(AppError::io("rel_path must be relative and contain no '..'"));
        }
        let full = base.join(rel);
        if let Some(parent) = full.parent() {
            std::fs::create_dir_all(parent).map_err(AppError::io)?;
        }
        std::fs::write(&full, content.as_bytes()).map_err(AppError::io)?;
        ensure_gitignore_entry(base, ".atelier/").map_err(AppError::io)
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atelier-fs-test-{}-{}-{:?}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rel_escapes_rejects_parent_and_absolute_paths() {
        assert!(rel_escapes(Path::new("../secret")));
        assert!(rel_escapes(Path::new("a/../../b")));
        assert!(rel_escapes(Path::new("/etc/passwd")));
    }

    #[test]
    fn rel_escapes_allows_nested_relative_paths() {
        assert!(!rel_escapes(Path::new(".atelier/tickets/1.md")));
        assert!(!rel_escapes(Path::new("file.md")));
        assert!(!rel_escapes(Path::new("./file.md")));
    }

    #[test]
    fn ensure_gitignore_creates_file_with_entry() {
        let dir = temp_dir("gi-create");
        ensure_gitignore_entry(&dir, ".atelier/").unwrap();
        let body = std::fs::read_to_string(dir.join(".gitignore")).unwrap();
        assert_eq!(body, ".atelier/\n");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ensure_gitignore_is_idempotent() {
        let dir = temp_dir("gi-idem");
        ensure_gitignore_entry(&dir, ".atelier/").unwrap();
        ensure_gitignore_entry(&dir, ".atelier/").unwrap();
        let body = std::fs::read_to_string(dir.join(".gitignore")).unwrap();
        assert_eq!(body.matches(".atelier/").count(), 1);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ensure_gitignore_appends_with_newline_when_missing() {
        let dir = temp_dir("gi-append");
        std::fs::write(dir.join(".gitignore"), "node_modules").unwrap();
        ensure_gitignore_entry(&dir, ".atelier/").unwrap();
        let body = std::fs::read_to_string(dir.join(".gitignore")).unwrap();
        assert_eq!(body, "node_modules\n.atelier/\n");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_read_file_reports_parse_error_for_binary_content() {
        let dir = temp_dir("read-binary");
        let file = dir.join("image.bin");
        std::fs::write(&file, [0xFF_u8, 0xFE, 0xFD, 0x00, 0x01]).unwrap();
        let err = local_read_file(file.to_string_lossy().to_string()).unwrap_err();
        assert_eq!(err.code, "parse_error");
        assert_eq!(err.message, "not a valid UTF-8 text file");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_read_file_reports_io_error_for_missing_file() {
        let dir = temp_dir("read-missing");
        let file = dir.join("does-not-exist.txt");
        let err = local_read_file(file.to_string_lossy().to_string()).unwrap_err();
        assert_eq!(err.code, "io_error");
        std::fs::remove_dir_all(&dir).ok();
    }
}
