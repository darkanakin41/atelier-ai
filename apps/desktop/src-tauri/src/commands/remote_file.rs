use crate::commands::ssh::{check_ssh_output, ssh_exec};
use crate::AppError;
use std::path::PathBuf;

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

/// Write `body` to `remote_path` over SSH, creating parent directories.
/// Base64-encodes the body and pipes it to `base64 -d` on the far side so
/// arbitrary content survives the shell transport.
pub fn write_remote_file(host: &str, remote_path: &str, body: &str) -> Result<(), AppError> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let b64 = STANDARD.encode(body.as_bytes());
    let cmd = format!("mkdir -p \"$(dirname {p})\" && base64 -d > {p}", p = remote_path);
    let mut child = ssh_exec(host, &cmd)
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
}
