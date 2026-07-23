use crate::commands::ssh::{check_ssh_output, shell_escape, ssh_exec};
use crate::AppError;
use serde::Serialize;
use std::io::Write;
use std::process::Stdio;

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
    let safe = shell_escape(folder);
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

fn not_found_error() -> AppError {
    AppError::new("not_found", "file not found")
}

fn not_found_or_io(e: std::io::Error) -> AppError {
    if e.kind() == std::io::ErrorKind::NotFound {
        not_found_error()
    } else {
        AppError::io(e)
    }
}

#[tauri::command]
pub fn local_read_file(path: String) -> Result<String, AppError> {
    let meta = std::fs::metadata(&path).map_err(not_found_or_io)?;
    if meta.len() > MAX_FILE_BYTES {
        return Err(AppError::io(format!("File too large ({} KB)", meta.len() / 1024)));
    }
    std::fs::read_to_string(&path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::InvalidData {
            AppError::parse("not a valid UTF-8 text file")
        } else {
            not_found_or_io(e)
        }
    })
}

fn classify_remote_read_error(stderr: String) -> AppError {
    if stderr.contains("No such file or directory") {
        not_found_error()
    } else {
        AppError::ssh(stderr)
    }
}

fn remote_read_file_blocking(host: &str, path: &str) -> Result<String, AppError> {
    let safe = shell_escape(path);
    let output = ssh_exec(host, &format!("cat '{}'", safe))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(classify_remote_read_error)?;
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

#[tauri::command]
pub async fn write_binary_file(path: String, base64_data: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let bytes = STANDARD
            .decode(base64_data.as_bytes())
            .map_err(|e| AppError::parse(e.to_string()))?;
        std::fs::write(&path, bytes).map_err(AppError::io)
    })
    .await
    .map_err(AppError::io)?
}

fn remote_write_command(path: &str) -> String {
    format!("cat > '{}'", shell_escape(path))
}

fn remote_write_file_blocking(host: &str, path: &str, content: &str) -> Result<(), AppError> {
    let mut child = ssh_exec(host, &remote_write_command(path))
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(AppError::io)?;
    child
        .stdin
        .take()
        .expect("stdin was piped")
        .write_all(content.as_bytes())
        .map_err(AppError::io)?;
    let output = child.wait_with_output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)
}

#[tauri::command]
pub async fn remote_write_text_file(host: String, path: String, content: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || remote_write_file_blocking(&host, &path, &content))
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
pub async fn write_atelier_file(folder: String, rel_path: String, content: String) -> Result<(), AppError> {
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
    fn remote_write_command_wraps_the_quoted_path_in_a_redirect() {
        assert_eq!(remote_write_command("/srv/app/CLAUDE.md"), "cat > '/srv/app/CLAUDE.md'");
    }

    #[test]
    fn remote_write_command_escapes_a_path_with_a_single_quote() {
        assert_eq!(remote_write_command("it's.md"), "cat > 'it'\\''s.md'");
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
    fn local_read_file_reports_not_found_for_missing_file() {
        let dir = temp_dir("read-missing");
        let file = dir.join("does-not-exist.txt");
        let err = local_read_file(file.to_string_lossy().to_string()).unwrap_err();
        assert_eq!(err.code, "not_found");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn classify_remote_read_error_detects_missing_file() {
        let err = classify_remote_read_error("cat: /tmp/x: No such file or directory".to_string());
        assert_eq!(err.code, "not_found");
    }

    #[test]
    fn classify_remote_read_error_falls_back_to_ssh_error_otherwise() {
        let err = classify_remote_read_error("Permission denied".to_string());
        assert_eq!(err.code, "ssh_error");
        assert_eq!(err.message, "Permission denied");
    }

    #[test]
    fn write_text_file_creates_a_new_file() {
        let dir = temp_dir("write-create");
        let file = dir.join("CLAUDE.md");
        let path = file.to_string_lossy().to_string();
        tauri::async_runtime::block_on(write_text_file(path, "# Hello".to_string())).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "# Hello");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_text_file_overwrites_existing_content() {
        let dir = temp_dir("write-overwrite");
        let file = dir.join("CLAUDE.md");
        std::fs::write(&file, "old content").unwrap();
        let path = file.to_string_lossy().to_string();
        tauri::async_runtime::block_on(write_text_file(path, "new content".to_string())).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "new content");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_binary_file_decodes_base64_and_writes_the_exact_bytes() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let dir = temp_dir("write-binary-create");
        let file = dir.join("screenshot.png");
        let path = file.to_string_lossy().to_string();
        // Not a full PNG, just byte content covering the full 0..255 range to catch any
        // accidental text/UTF-8 handling of what must stay raw binary.
        let png_like_bytes: Vec<u8> = (0..=255).collect();
        let encoded = STANDARD.encode(&png_like_bytes);
        tauri::async_runtime::block_on(write_binary_file(path, encoded)).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), png_like_bytes);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_binary_file_overwrites_existing_content() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let dir = temp_dir("write-binary-overwrite");
        let file = dir.join("screenshot.png");
        std::fs::write(&file, [0xAA_u8, 0xBB, 0xCC]).unwrap();
        let path = file.to_string_lossy().to_string();
        let new_bytes: Vec<u8> = vec![0x89, 0x50, 0x4E, 0x47];
        let encoded = STANDARD.encode(&new_bytes);
        tauri::async_runtime::block_on(write_binary_file(path, encoded)).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), new_bytes);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_binary_file_rejects_invalid_base64() {
        let dir = temp_dir("write-binary-invalid");
        let file = dir.join("screenshot.png");
        let path = file.to_string_lossy().to_string();
        let err = tauri::async_runtime::block_on(write_binary_file(path, "not-valid-base64!!".to_string())).unwrap_err();
        assert_eq!(err.code, "parse_error");
        assert!(!file.exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_binary_file_reports_io_error_when_the_parent_directory_is_missing() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let dir = temp_dir("write-binary-missing-parent");
        let file = dir.join("does-not-exist").join("screenshot.png");
        let path = file.to_string_lossy().to_string();
        let encoded = STANDARD.encode([0x89, 0x50, 0x4E, 0x47]);
        let err = tauri::async_runtime::block_on(write_binary_file(path, encoded)).unwrap_err();
        assert_eq!(err.code, "io_error");
        std::fs::remove_dir_all(&dir).ok();
    }
}
