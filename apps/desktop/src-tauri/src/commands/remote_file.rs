use crate::commands::ssh::{check_ssh_output, shell_quote, ssh_exec};
use crate::AppError;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Resolve a $HOME-relative path from its components, optionally appending a
/// trailing filename. Callers whose last component *is* the filename pass
/// `None`; callers with a separate filename constant pass `Some`.
pub fn resolve_local(components: &[&str], filename: Option<&str>) -> PathBuf {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let mut path = components.iter().fold(home, |p, c| p.join(c));
    if let Some(f) = filename {
        path = path.join(f);
    }
    path
}

/// Remote (`~/`-relative) counterpart of [`resolve_local`], joining with `/`.
pub fn resolve_remote(components: &[&str], filename: Option<&str>) -> String {
    let joined = components.join("/");
    match filename {
        Some(f) => format!("~/{joined}/{f}"),
        None => format!("~/{joined}"),
    }
}

/// Write `body` to a temp file beside the target, then rename it over the
/// target, so a failed write never leaves a truncated file. Keeps the target's
/// mode. A symlink is resolved so the file it points to is replaced, not the link.
pub fn write_local_file(path: &Path, body: &str) -> Result<(), AppError> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let target = if path.is_symlink() { std::fs::canonicalize(path)? } else { path.to_path_buf() };
    let dir = target.parent().ok_or_else(|| AppError::io("The file has no parent folder"))?;
    std::fs::create_dir_all(dir)?;
    // A rename would replace a read-only file, so open it for writing to be refused.
    let permissions = match std::fs::OpenOptions::new().write(true).open(&target) {
        Ok(file) => Some(file.metadata()?.permissions()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(AppError::io(format!("Couldn't write {}: {e}", target.display()))),
    };
    let temp = dir.join(format!(
        ".atelier-write.{}.{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let written = write_new_file(&temp, permissions, body).and_then(|()| std::fs::rename(&temp, &target));
    if written.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    written.map_err(|e| AppError::io(format!("Couldn't write {}: {e}", target.display())))
}

fn write_new_file(path: &Path, permissions: Option<std::fs::Permissions>, body: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create(path)?;
    if let Some(permissions) = permissions {
        file.set_permissions(permissions)?;
    }
    file.write_all(body.as_bytes())?;
    file.sync_all()
}

/// Decodes stdin into a temp file beside the target, then renames it over the
/// target, so a failed decode or a dropped connection never leaves a truncated
/// file. `cp -p` first gives the temp file the target's mode. A symlink is
/// resolved so the file it points to is replaced, not the link.
fn write_command(remote_path: &str) -> String {
    let script = format!(
        "p={remote_path}; \
         if [ -L \"$p\" ]; then p=\"$(readlink -f \"$p\")\" || exit 1; fi; \
         d=\"$(dirname \"$p\")\" && mkdir -p \"$d\" && t=\"$(mktemp \"$d/.atelier-write.XXXXXX\")\" || exit 1; \
         {{ [ ! -e \"$p\" ] || cp -p \"$p\" \"$t\"; }} && base64 -d > \"$t\" && mv -f \"$t\" \"$p\" || {{ rm -f \"$t\"; exit 1; }}"
    );
    format!("sh -c {}", shell_quote(&script))
}

/// Write `body` to `remote_path` over SSH, creating parent directories.
/// `remote_path` is a shell expression, so a leading `~` expands. The body
/// travels base64-encoded so arbitrary content survives the shell transport.
pub fn write_remote_file(host: &str, remote_path: &str, body: &str) -> Result<(), AppError> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let b64 = STANDARD.encode(body.as_bytes());
    let mut child = ssh_exec(host, &write_command(remote_path))
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(AppError::io)?;
    use std::io::Write;
    child.stdin.take().unwrap().write_all(b64.as_bytes()).map_err(AppError::io)?;
    let out = child.wait_with_output().map_err(AppError::io)?;
    check_ssh_output(&out).map_err(AppError::ssh)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_remote_without_filename_joins_components() {
        assert_eq!(resolve_remote(&[".claude", "settings.json"], None), "~/.claude/settings.json");
    }

    #[test]
    fn resolve_remote_appends_trailing_filename() {
        assert_eq!(
            resolve_remote(&[".config", "opencode", "plugins"], Some("atelier-status.js")),
            "~/.config/opencode/plugins/atelier-status.js"
        );
    }

    #[test]
    fn resolve_local_appends_optional_filename() {
        let with = resolve_local(&[".config", "opencode", "plugins"], Some("atelier-status.js"));
        assert_eq!(with.file_name().unwrap(), "atelier-status.js");
        let without = resolve_local(&[".claude", "settings.json"], None);
        assert_eq!(without.file_name().unwrap(), "settings.json");
    }

    #[test]
    fn write_command_runs_in_sh_and_renames_a_temp_file_over_the_target() {
        let cmd = write_command("~/.claude/settings.json");
        assert!(cmd.starts_with("sh -c '"));
        assert!(cmd.contains("p=~/.claude/settings.json;"));
        assert!(cmd.contains("base64 -d > \"$t\" && mv -f \"$t\" \"$p\""));
        assert!(!cmd.contains("base64 -d > \"$p\""));
    }

    #[cfg(unix)]
    mod run {
        use super::*;
        use std::io::Write;
        use std::os::unix::fs::{symlink, PermissionsExt};
        use std::path::{Path, PathBuf};
        use std::process::{Command, Stdio};

        fn scratch(name: &str) -> PathBuf {
            let dir = std::env::temp_dir().join(format!("atelier-remote-file-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            dir
        }

        fn run_write(path: &Path, stdin: &str) -> bool {
            let mut child = Command::new("sh")
                .arg("-c")
                .arg(write_command(&shell_quote(&path.display().to_string())))
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            child.stdin.take().unwrap().write_all(stdin.as_bytes()).unwrap();
            child.wait().unwrap().success()
        }

        fn b64(body: &str) -> String {
            use base64::{engine::general_purpose::STANDARD, Engine};
            STANDARD.encode(body)
        }

        #[test]
        fn replaces_the_file_and_keeps_its_mode() {
            let dir = scratch("mode");
            let file = dir.join("settings.json");
            std::fs::write(&file, "old").unwrap();
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o640)).unwrap();
            assert!(run_write(&file, &b64("{\"new\":true}")));
            assert_eq!(std::fs::read_to_string(&file).unwrap(), "{\"new\":true}");
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o640);
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        }

        #[test]
        fn a_local_write_keeps_the_mode_and_leaves_no_temp_file() {
            let dir = scratch("local-mode");
            let file = dir.join("settings.json");
            std::fs::write(&file, "old").unwrap();
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o640)).unwrap();
            write_local_file(&file, "new").unwrap();
            assert_eq!(std::fs::read_to_string(&file).unwrap(), "new");
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o640);
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        }

        #[test]
        fn a_local_write_goes_through_a_relative_symlink() {
            let dir = scratch("local-link");
            std::fs::create_dir(dir.join("dotfiles")).unwrap();
            let target = dir.join("dotfiles/real.json");
            let link = dir.join("settings.json");
            std::fs::write(&target, "old").unwrap();
            symlink("dotfiles/real.json", &link).unwrap();
            write_local_file(&link, "new").unwrap();
            assert!(link.is_symlink());
            assert_eq!(std::fs::read_to_string(&target).unwrap(), "new");
            assert_eq!(std::fs::read_dir(dir.join("dotfiles")).unwrap().count(), 1);
        }

        #[test]
        fn a_local_write_replaces_the_file_instead_of_truncating_it() {
            let dir = scratch("local-rename");
            let file = dir.join("settings.json");
            std::fs::write(&file, "old").unwrap();
            let mut before = std::fs::File::open(&file).unwrap();
            write_local_file(&file, "new").unwrap();
            let mut text = String::new();
            std::io::Read::read_to_string(&mut before, &mut text).unwrap();
            assert_eq!(text, "old");
        }

        #[test]
        fn a_local_write_refuses_a_read_only_file() {
            let dir = scratch("local-readonly");
            let file = dir.join("settings.json");
            std::fs::write(&file, "old").unwrap();
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o444)).unwrap();
            assert!(write_local_file(&file, "new").is_err());
            assert_eq!(std::fs::read_to_string(&file).unwrap(), "old");
        }

        #[test]
        fn creates_missing_folders() {
            let dir = scratch("create");
            let file = dir.join("a").join("b.json");
            assert!(run_write(&file, &b64("x")));
            assert_eq!(std::fs::read_to_string(&file).unwrap(), "x");
        }

        #[test]
        fn a_failed_decode_leaves_the_file_untouched() {
            let dir = scratch("bad");
            let file = dir.join("settings.json");
            std::fs::write(&file, "keep me").unwrap();
            assert!(!run_write(&file, "!!! not base64 !!!"));
            assert_eq!(std::fs::read_to_string(&file).unwrap(), "keep me");
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        }

        #[test]
        fn writes_through_a_symlink() {
            let dir = scratch("link");
            let target = dir.join("real.json");
            let link = dir.join("settings.json");
            std::fs::write(&target, "old").unwrap();
            symlink(&target, &link).unwrap();
            assert!(run_write(&link, &b64("new")));
            assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
            assert_eq!(std::fs::read_to_string(&target).unwrap(), "new");
        }
    }
}
