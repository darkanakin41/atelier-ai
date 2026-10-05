use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::AppError;
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use serde::Serialize;
use std::io::Write;
use std::process::Stdio;

#[derive(Serialize)]
pub struct FsEntry {
    pub name: String,
    pub is_dir: bool,
}

fn build_gitignore(base: &std::path::Path, content: &str) -> Gitignore {
    let mut builder = GitignoreBuilder::new(base);
    for line in content.lines() {
        let _ = builder.add_line(None, line);
    }
    builder.build().unwrap_or_else(|_| Gitignore::empty())
}

/// `.git` stays hidden even with `show_ignored` on; everything else is gated by the
/// workspace's `.gitignore` unless the caller asked to see ignored entries too.
fn is_hidden_entry(matcher: &Gitignore, base: &std::path::Path, name: &str, is_dir: bool, show_ignored: bool) -> bool {
    if name == ".git" {
        return true;
    }
    !show_ignored && matcher.matched(base.join(name), is_dir).is_ignore()
}

#[tauri::command]
pub fn local_read_dir(folder: String, show_ignored: bool) -> Result<Vec<FsEntry>, AppError> {
    let base = std::path::Path::new(&folder);
    let gitignore_content = std::fs::read_to_string(base.join(".gitignore")).unwrap_or_default();
    let matcher = build_gitignore(base, &gitignore_content);

    let mut entries: Vec<FsEntry> = std::fs::read_dir(&folder)
        .map_err(AppError::io)?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let is_dir = e.path().is_dir();
            if is_hidden_entry(&matcher, base, &name, is_dir, show_ignored) {
                return None;
            }
            Some(FsEntry { name, is_dir })
        })
        .collect();

    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
    Ok(entries)
}

fn remote_gitignore_content(host: &str, folder: &str) -> String {
    let path = format!("{}/.gitignore", folder.trim_end_matches('/'));
    let cmd = format!("cat {} 2>/dev/null", remote_path_arg(&path));
    ssh_exec(host, &cmd)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default()
}

fn remote_read_dir_blocking(host: &str, folder: &str, show_ignored: bool) -> Result<Vec<FsEntry>, AppError> {
    let cmd = format!(
        "find {} -maxdepth 1 -mindepth 1 -printf '%y\\t%f\\n' 2>/dev/null",
        remote_path_arg(folder)
    );

    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;

    let base = std::path::Path::new(folder);
    let gitignore_content = if show_ignored { String::new() } else { remote_gitignore_content(host, folder) };
    let matcher = build_gitignore(base, &gitignore_content);

    let mut entries: Vec<FsEntry> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let (kind, name) = line.split_once('\t')?;
            let is_dir = kind == "d";
            if is_hidden_entry(&matcher, base, name, is_dir, show_ignored) {
                return None;
            }
            Some(FsEntry { name: name.to_string(), is_dir })
        })
        .collect();

    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
    Ok(entries)
}

#[tauri::command]
pub async fn remote_read_dir(host: String, folder: String, show_ignored: bool) -> Result<Vec<FsEntry>, AppError> {
    tauri::async_runtime::spawn_blocking(move || remote_read_dir_blocking(&host, &folder, show_ignored))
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

fn read_local_bytes(path: &str, max: u64) -> Result<Vec<u8>, AppError> {
    let meta = std::fs::metadata(path).map_err(not_found_or_io)?;
    if meta.len() > max {
        return Err(AppError::io(format!("File too large ({} KB)", meta.len() / 1024)));
    }
    std::fs::read(path).map_err(not_found_or_io)
}

#[tauri::command]
pub fn local_read_file(path: String) -> Result<String, AppError> {
    let bytes = read_local_bytes(&path, MAX_FILE_BYTES)?;
    String::from_utf8(bytes).map_err(|_| AppError::parse("not a valid UTF-8 text file"))
}

const MAX_IMAGE_BYTES: u64 = 8 * 1024 * 1024;

#[tauri::command]
pub async fn local_read_file_binary(path: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        use base64::{engine::general_purpose::STANDARD, Engine};
        Ok(STANDARD.encode(read_local_bytes(&path, MAX_IMAGE_BYTES)?))
    })
    .await
    .map_err(AppError::io)?
}

fn classify_remote_read_error(stderr: String) -> AppError {
    if stderr.contains("No such file or directory") {
        not_found_error()
    } else {
        AppError::ssh(stderr)
    }
}

fn cap_bytes(bytes: Vec<u8>, max: u64) -> Result<Vec<u8>, AppError> {
    if bytes.len() as u64 > max {
        return Err(AppError::io(format!("File too large (over {} KB)", max / 1024)));
    }
    Ok(bytes)
}

// `head -c` (rather than `cat`) caps what the remote side ever emits, so an oversized file
// is never buffered in full before `cap_bytes` rejects it — `head` still exits non-zero with
// the same "No such file or directory" message `cat` would for a missing path.
fn read_remote_bytes(host: &str, path: &str, max: u64) -> Result<Vec<u8>, AppError> {
    let cmd = format!("head -c {} -- {}", max + 1, remote_path_arg(path));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(classify_remote_read_error)?;
    cap_bytes(output.stdout, max)
}

fn remote_read_file_blocking(host: &str, path: &str) -> Result<String, AppError> {
    let bytes = read_remote_bytes(host, path, MAX_FILE_BYTES)?;
    String::from_utf8(bytes).map_err(|_| AppError::parse("not a valid UTF-8 text file"))
}

#[tauri::command]
pub async fn remote_read_file(host: String, path: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || remote_read_file_blocking(&host, &path))
        .await
        .map_err(AppError::io)?
}

fn remote_read_file_binary_blocking(host: &str, path: &str) -> Result<String, AppError> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let bytes = read_remote_bytes(host, path, MAX_IMAGE_BYTES)?;
    Ok(STANDARD.encode(bytes))
}

#[tauri::command]
pub async fn remote_read_file_binary(host: String, path: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || remote_read_file_binary_blocking(&host, &path))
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
    format!("cat > {}", remote_path_arg(path))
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
pub(crate) fn rel_escapes(rel: &std::path::Path) -> bool {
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

fn prepare_atelier_write(folder: &str, rel_path: &str) -> Result<(), AppError> {
    let base = std::path::Path::new(folder);
    let rel = std::path::Path::new(rel_path);
    if rel_escapes(rel) {
        return Err(AppError::io("rel_path must be relative and contain no '..'"));
    }
    if let Some(parent) = base.join(rel).parent() {
        std::fs::create_dir_all(parent).map_err(AppError::io)?;
    }
    ensure_gitignore_entry(base, ".atelier/").map_err(AppError::io)
}

#[tauri::command]
pub async fn write_atelier_file(folder: String, rel_path: String, content: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        prepare_atelier_write(&folder, &rel_path)?;
        std::fs::write(std::path::Path::new(&folder).join(&rel_path), content.as_bytes()).map_err(AppError::io)
    })
    .await
    .map_err(AppError::io)?
}

/// Split a `/`-separated path into (stem, extension-including-dot), looking only at the
/// last segment so a dotted directory (`.atelier/…`) can't be mistaken for the extension.
fn split_extension(rel_path: &str) -> (&str, &str) {
    let name_start = rel_path.rfind('/').map(|i| i + 1).unwrap_or(0);
    match rel_path[name_start..].rfind('.').filter(|&i| i > 0) {
        Some(i) => rel_path.split_at(name_start + i),
        None => (rel_path, ""),
    }
}

fn unique_rel_path(base: &std::path::Path, rel_path: &str) -> String {
    if !base.join(rel_path).exists() {
        return rel_path.to_string();
    }
    let (stem, ext) = split_extension(rel_path);
    (2..)
        .map(|n| format!("{stem}-{n}{ext}"))
        .find(|candidate| !base.join(candidate).exists())
        .expect("an unbounded range always reaches a free name")
}

/// Writes base64 image bytes under the workspace's `.atelier/`, returning the
/// workspace-relative path actually written — which gains a `-2`/`-3` suffix rather than
/// overwriting an existing file.
#[tauri::command]
pub async fn write_atelier_binary_file(folder: String, rel_path: String, base64_data: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let bytes = STANDARD
            .decode(base64_data.as_bytes())
            .map_err(|e| AppError::parse(e.to_string()))?;
        prepare_atelier_write(&folder, &rel_path)?;
        let base = std::path::Path::new(&folder);
        let written = unique_rel_path(base, &rel_path);
        std::fs::write(base.join(&written), bytes).map_err(AppError::io)?;
        Ok(written)
    })
    .await
    .map_err(AppError::io)?
}

/// Prefixes the echoed path so `parse_remote_written_path` can pick it out of a login
/// shell's own banner/logout chatter on the same stdout.
const REMOTE_PATH_MARKER: &str = "ATELIER_SCREENSHOT_PATH:";

/// The decoder preflight has to be the first clause: shell redirection creates the target
/// file before the command on its left runs, so `base64 -d > f.png` on a host without
/// `base64` would leave a zero-byte PNG behind. Decoding into `<path>.tmp` and renaming on
/// success likewise keeps a dropped connection from leaving a truncated file at the real
/// path. The chosen name is echoed back because the collision loop picks it remotely.
/// The `.gitignore` entry `ensure_gitignore_entry` maintains locally is ensured here in
/// the same round trip — that helper is local-fs only, and a screenshot of whatever was
/// on screen must not become an untracked file an agent can `git add -A`.
fn remote_write_binary_command(folder: &str, rel_path: &str) -> String {
    let folder = folder.trim_end_matches('/');
    let path = format!("{folder}/{rel_path}");
    let (stem, ext) = split_extension(&path);
    let (rel_stem, _) = split_extension(rel_path);
    let (parent, _) = path.rsplit_once('/').expect("path is built around a '/' separator");
    let gitignore_path = format!("{folder}/.gitignore");
    format!(
        "command -v base64 >/dev/null 2>&1 || exit 127; \
         mkdir -p {parent} || exit 1; \
         gi={gitignore}; grep -qxF '.atelier/' \"$gi\" 2>/dev/null || {{ [ -s \"$gi\" ] && [ -n \"$(tail -c1 \"$gi\")\" ] && printf '\\n' >> \"$gi\"; printf '%s\\n' '.atelier/' >> \"$gi\"; }}; \
         rel={rel}; p={full}; n=2; while [ -e \"$p\" ]; do rel={rel_stem}\"-$n\"{ext}; p={stem}\"-$n\"{ext}; n=$((n+1)); done; \
         base64 -d > \"$p.tmp\" && mv \"$p.tmp\" \"$p\" && printf '{marker}%s\\n' \"$rel\"",
        marker = REMOTE_PATH_MARKER,
        parent = remote_path_arg(parent),
        gitignore = remote_path_arg(&gitignore_path),
        rel = shell_quote(rel_path),
        full = remote_path_arg(&path),
        rel_stem = shell_quote(rel_stem),
        stem = remote_path_arg(stem),
        ext = shell_quote(ext),
    )
}

fn classify_remote_write_error(host: &str, code: Option<i32>, stderr: String) -> AppError {
    if code == Some(127) {
        AppError::new(
            "missing_remote_tool",
            format!("`base64` is not available on {host} — install coreutils there to attach screenshots."),
        )
    } else {
        AppError::ssh(stderr)
    }
}

// The remote script tracks `rel` (the already-relative rel_path) alongside the
// absolute `p` it writes, and echoes `$rel`, so this only has to pick the marked
// line out of whatever else came back on stdout (login-shell banners, etc.) — no
// local prefix-stripping needed, which would otherwise miss for a `~`-relative
// folder once the remote expands `$HOME` in `p`.
fn parse_remote_written_path(stdout: &str) -> Option<String> {
    stdout
        .split(['\n', '\r'])
        .find_map(|line| line.trim().strip_prefix(REMOTE_PATH_MARKER))
        .map(str::to_string)
}

fn remote_write_binary_blocking(host: &str, folder: &str, rel_path: &str, base64_data: &str) -> Result<String, AppError> {
    if rel_escapes(std::path::Path::new(rel_path)) {
        return Err(AppError::io("rel_path must be relative and contain no '..'"));
    }

    let mut child = ssh_exec(host, &remote_write_binary_command(folder, rel_path))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(AppError::io)?;
    // The payload is megabytes, so it can't be written inline: it blocks until the remote
    // drains it, while a chatty login shell can fill the stderr pipe in the meantime and
    // deadlock both ends. Writing on its own thread lets `wait_with_output` drain the
    // output pipes concurrently. Dropping the handle there is also what signals EOF, which
    // `base64 -d` needs to terminate.
    let mut stdin = child.stdin.take().expect("stdin was piped");
    let payload = base64_data.to_string();
    let writer = std::thread::spawn(move || stdin.write_all(payload.as_bytes()));

    let output = child.wait_with_output().map_err(AppError::io)?;
    // A failed preflight exits before reading stdin, so the payload write breaks the pipe.
    // The exit status is the more informative failure, so it is checked first.
    if let Err(stderr) = check_ssh_output(&output) {
        return Err(classify_remote_write_error(host, output.status.code(), stderr));
    }
    writer.join().expect("stdin writer thread panicked").map_err(AppError::io)?;

    parse_remote_written_path(&String::from_utf8_lossy(&output.stdout))
        .ok_or_else(|| AppError::ssh("the remote host reported no written screenshot path"))
}

/// Remote counterpart of `write_atelier_binary_file`: the agent runs on the far side, so
/// the screenshot has to land in the remote workspace folder to be openable at all.
#[tauri::command]
pub async fn remote_write_atelier_binary_file(
    host: String,
    folder: String,
    rel_path: String,
    base64_data: String,
) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || remote_write_binary_blocking(&host, &folder, &rel_path, &base64_data))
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
    fn is_hidden_entry_always_hides_dot_git_even_when_show_ignored_is_true() {
        let dir = temp_dir("hidden-dot-git");
        let matcher = build_gitignore(&dir, "");
        assert!(is_hidden_entry(&matcher, &dir, ".git", true, false));
        assert!(is_hidden_entry(&matcher, &dir, ".git", true, true));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn is_hidden_entry_hides_gitignored_names_unless_show_ignored_is_true() {
        let dir = temp_dir("hidden-gitignored");
        let matcher = build_gitignore(&dir, "node_modules\ndist\n");
        assert!(is_hidden_entry(&matcher, &dir, "node_modules", true, false));
        assert!(is_hidden_entry(&matcher, &dir, "dist", true, false));
        assert!(!is_hidden_entry(&matcher, &dir, "node_modules", true, true));
        assert!(!is_hidden_entry(&matcher, &dir, "dist", true, true));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn is_hidden_entry_leaves_unmatched_names_visible() {
        let dir = temp_dir("hidden-unmatched");
        let matcher = build_gitignore(&dir, "node_modules\n");
        assert!(!is_hidden_entry(&matcher, &dir, "src", true, false));
        assert!(!is_hidden_entry(&matcher, &dir, "README.md", false, false));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn build_gitignore_matches_negated_patterns() {
        let dir = temp_dir("negated");
        let matcher = build_gitignore(&dir, "*.log\n!keep.log\n");
        assert!(matcher.matched(dir.join("debug.log"), false).is_ignore());
        assert!(!matcher.matched(dir.join("keep.log"), false).is_ignore());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_read_dir_filters_gitignored_entries_and_dot_git_by_default() {
        let dir = temp_dir("read-dir-filtered");
        std::fs::write(dir.join(".gitignore"), "node_modules\n").unwrap();
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::write(dir.join("src.rs"), "").unwrap();

        let entries = local_read_dir(dir.to_string_lossy().to_string(), false).unwrap();
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert!(names.contains(&"src.rs"));
        assert!(names.contains(&".gitignore"));
        assert!(!names.contains(&"node_modules"));
        assert!(!names.contains(&".git"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_read_dir_show_ignored_still_hides_dot_git_but_reveals_gitignored_entries() {
        let dir = temp_dir("read-dir-show-ignored");
        std::fs::write(dir.join(".gitignore"), "node_modules\n").unwrap();
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();

        let entries = local_read_dir(dir.to_string_lossy().to_string(), true).unwrap();
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert!(names.contains(&"node_modules"));
        assert!(!names.contains(&".git"));
        std::fs::remove_dir_all(&dir).ok();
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
    fn local_read_file_binary_encodes_the_exact_bytes_as_base64() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let dir = temp_dir("read-binary-encode");
        let file = dir.join("image.png");
        let bytes: Vec<u8> = (0..=255).collect();
        std::fs::write(&file, &bytes).unwrap();
        let encoded = tauri::async_runtime::block_on(local_read_file_binary(file.to_string_lossy().to_string())).unwrap();
        assert_eq!(encoded, STANDARD.encode(&bytes));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_read_file_binary_reports_not_found_for_missing_file() {
        let dir = temp_dir("read-binary-missing");
        let file = dir.join("does-not-exist.png");
        let err = tauri::async_runtime::block_on(local_read_file_binary(file.to_string_lossy().to_string())).unwrap_err();
        assert_eq!(err.code, "not_found");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_read_file_binary_rejects_a_file_over_the_size_limit() {
        let dir = temp_dir("read-binary-too-large");
        let file = dir.join("huge.png");
        std::fs::write(&file, vec![0u8; (MAX_IMAGE_BYTES + 1) as usize]).unwrap();
        let err = tauri::async_runtime::block_on(local_read_file_binary(file.to_string_lossy().to_string())).unwrap_err();
        assert_eq!(err.code, "io_error");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cap_bytes_passes_through_bytes_within_the_limit() {
        let bytes = vec![1u8, 2, 3];
        assert_eq!(cap_bytes(bytes.clone(), 3).unwrap(), bytes);
    }

    #[test]
    fn cap_bytes_reports_the_configured_limit_not_the_observed_size() {
        let err = cap_bytes(vec![0u8; 2049], 2048).unwrap_err();
        assert_eq!(err.code, "io_error");
        assert_eq!(err.message, "File too large (over 2 KB)");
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
    fn split_extension_ignores_dots_in_directory_segments() {
        assert_eq!(split_extension(".atelier/screenshots/host_2026.png"), (".atelier/screenshots/host_2026", ".png"));
        assert_eq!(split_extension("noext"), ("noext", ""));
        assert_eq!(split_extension(".atelier/screenshots/noext"), (".atelier/screenshots/noext", ""));
        assert_eq!(split_extension(".gitignore"), (".gitignore", ""));
    }

    #[test]
    fn unique_rel_path_keeps_a_free_name_and_suffixes_taken_ones() {
        let dir = temp_dir("unique-rel");
        std::fs::create_dir_all(dir.join(".atelier/screenshots")).unwrap();
        let rel = ".atelier/screenshots/shot.png";
        assert_eq!(unique_rel_path(&dir, rel), rel);

        std::fs::write(dir.join(rel), "x").unwrap();
        assert_eq!(unique_rel_path(&dir, rel), ".atelier/screenshots/shot-2.png");

        std::fs::write(dir.join(".atelier/screenshots/shot-2.png"), "x").unwrap();
        assert_eq!(unique_rel_path(&dir, rel), ".atelier/screenshots/shot-3.png");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_atelier_binary_file_creates_the_directory_gitignore_and_exact_bytes() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let dir = temp_dir("atelier-binary-create");
        let bytes: Vec<u8> = (0..=255).collect();
        let written = tauri::async_runtime::block_on(write_atelier_binary_file(
            dir.to_string_lossy().to_string(),
            ".atelier/screenshots/shot.png".to_string(),
            STANDARD.encode(&bytes),
        ))
        .unwrap();
        assert_eq!(written, ".atelier/screenshots/shot.png");
        assert_eq!(std::fs::read(dir.join(&written)).unwrap(), bytes);
        assert_eq!(std::fs::read_to_string(dir.join(".gitignore")).unwrap(), ".atelier/\n");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_atelier_binary_file_suffixes_instead_of_overwriting() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let dir = temp_dir("atelier-binary-collide");
        std::fs::create_dir_all(dir.join(".atelier/screenshots")).unwrap();
        std::fs::write(dir.join(".atelier/screenshots/shot.png"), b"original").unwrap();
        let written = tauri::async_runtime::block_on(write_atelier_binary_file(
            dir.to_string_lossy().to_string(),
            ".atelier/screenshots/shot.png".to_string(),
            STANDARD.encode([0x89, 0x50, 0x4E, 0x47]),
        ))
        .unwrap();
        assert_eq!(written, ".atelier/screenshots/shot-2.png");
        assert_eq!(std::fs::read(dir.join(".atelier/screenshots/shot.png")).unwrap(), b"original");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_atelier_binary_file_rejects_a_rel_path_escaping_the_workspace() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let dir = temp_dir("atelier-binary-escape");
        let err = tauri::async_runtime::block_on(write_atelier_binary_file(
            dir.to_string_lossy().to_string(),
            "../outside.png".to_string(),
            STANDARD.encode([0x89]),
        ))
        .unwrap_err();
        assert_eq!(err.code, "io_error");
        std::fs::remove_dir_all(&dir).ok();
    }

    const REL_SHOT: &str = ".atelier/screenshots/shot.png";

    #[test]
    fn remote_write_binary_command_preflights_the_decoder_before_any_redirection() {
        let cmd = remote_write_binary_command("/srv/app", REL_SHOT);
        assert!(cmd.starts_with("command -v base64 >/dev/null 2>&1 || exit 127;"));
        assert!(cmd.find("|| exit 127").unwrap() < cmd.find("base64 -d >").unwrap());
    }

    #[test]
    fn remote_write_binary_command_decodes_to_a_temp_path_then_renames() {
        let cmd = remote_write_binary_command("/srv/app", REL_SHOT);
        assert!(cmd.contains("mkdir -p '/srv/app/.atelier/screenshots'"));
        assert!(cmd.contains("p='/srv/app/.atelier/screenshots/shot.png'"));
        assert!(cmd.contains("base64 -d > \"$p.tmp\" && mv \"$p.tmp\" \"$p\""));
        assert!(cmd.trim_end().ends_with("printf 'ATELIER_SCREENSHOT_PATH:%s\\n' \"$rel\""));
    }

    #[test]
    fn parse_remote_written_path_returns_the_marked_line() {
        // The remote script tracks `rel` (the already-relative rel_path) alongside
        // the absolute `p` it actually writes to, and echoes `$rel` — so the marked
        // line is the relative path as-is, independent of $HOME expansion.
        let stdout = format!("{REMOTE_PATH_MARKER}.atelier/screenshots/shot.png\n");
        assert_eq!(parse_remote_written_path(&stdout).unwrap(), ".atelier/screenshots/shot.png");
    }

    #[test]
    fn parse_remote_written_path_ignores_login_shell_chatter_around_it() {
        let stdout = format!(
            "Welcome to build-box\r\nnvm: v20\n{REMOTE_PATH_MARKER}.atelier/screenshots/shot-2.png\nlogout banner\n"
        );
        assert_eq!(parse_remote_written_path(&stdout).unwrap(), ".atelier/screenshots/shot-2.png");
    }

    #[test]
    fn parse_remote_written_path_returns_none_when_the_marker_is_absent() {
        assert!(parse_remote_written_path("Welcome to build-box\n").is_none());
    }

    #[test]
    fn remote_write_binary_command_ensures_the_gitignore_entry_before_writing() {
        let cmd = remote_write_binary_command("/srv/app", REL_SHOT);
        assert!(cmd.contains("gi='/srv/app/.gitignore'"));
        assert!(cmd.contains("grep -qxF '.atelier/' \"$gi\""));
        assert!(cmd.contains("printf '%s\\n' '.atelier/' >> \"$gi\""));
        assert!(cmd.find("gi=").unwrap() < cmd.find("base64 -d >").unwrap());
    }

    #[test]
    fn remote_write_binary_command_suffixes_a_taken_name_remotely() {
        let cmd = remote_write_binary_command("/srv/app", "shot.png");
        assert!(cmd.contains(
            "while [ -e \"$p\" ]; do rel='shot'\"-$n\"'.png'; p='/srv/app/shot'\"-$n\"'.png'; n=$((n+1)); done"
        ));
    }

    #[test]
    fn remote_write_binary_command_suffixes_a_taken_name_under_a_subdirectory() {
        // rel_stem must come from the relative path's own segments (".atelier/screenshots/shot"),
        // not accidentally from the folder-prefixed absolute stem.
        let cmd = remote_write_binary_command("/srv/app", REL_SHOT);
        assert!(cmd.contains("rel='.atelier/screenshots/shot'\"-$n\"'.png'"));
    }

    #[test]
    fn remote_write_binary_command_escapes_a_folder_with_a_single_quote() {
        let cmd = remote_write_binary_command("/srv/it's", REL_SHOT);
        assert!(cmd.contains("mkdir -p '/srv/it'\\''s/.atelier/screenshots'"));
        assert!(cmd.contains("gi='/srv/it'\\''s/.gitignore'"));
        assert!(cmd.contains("p='/srv/it'\\''s/.atelier/screenshots/shot.png'"));
    }

    #[test]
    fn remote_write_binary_command_does_not_double_the_folder_separator() {
        let cmd = remote_write_binary_command("/srv/app/", REL_SHOT);
        assert!(cmd.contains("p='/srv/app/.atelier/screenshots/shot.png'"));
        assert!(!cmd.contains("//"));
    }

    #[test]
    fn remote_write_binary_command_expands_a_tilde_folder() {
        let cmd = remote_write_binary_command("~/projects", REL_SHOT);
        assert!(cmd.contains("mkdir -p \"$HOME\"/'projects/.atelier/screenshots'"));
        assert!(cmd.contains("gi=\"$HOME\"/'projects/.gitignore'"));
        assert!(cmd.contains("p=\"$HOME\"/'projects/.atelier/screenshots/shot.png'"));
        // `rel` is built from rel_path alone (never the ~-relative folder), so the
        // echoed path stays relative regardless of $HOME expansion (see #421) —
        // unlike `p`, it needs no tilde-specific handling at all.
        assert!(cmd.contains("rel='.atelier/screenshots/shot.png'"));
        assert!(cmd.trim_end().ends_with("printf 'ATELIER_SCREENSHOT_PATH:%s\\n' \"$rel\""));
    }

    #[test]
    fn classify_remote_write_error_names_the_host_and_the_missing_tool() {
        let err = classify_remote_write_error("build-box", Some(127), String::new());
        assert_eq!(err.code, "missing_remote_tool");
        assert!(err.message.contains("build-box"));
        assert!(err.message.contains("base64"));
    }

    #[test]
    fn classify_remote_write_error_falls_back_to_ssh_error_otherwise() {
        let err = classify_remote_write_error("build-box", Some(1), "mkdir: permission denied".to_string());
        assert_eq!(err.code, "ssh_error");
        assert_eq!(err.message, "mkdir: permission denied");
    }

    #[test]
    fn remote_write_atelier_binary_file_rejects_a_rel_path_escaping_the_workspace() {
        let err = remote_write_binary_blocking("host", "/srv/app", "../outside.png", "AA==").unwrap_err();
        assert_eq!(err.code, "io_error");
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
