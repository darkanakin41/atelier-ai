//! Whether the user trusts a chat's folder. `claude -p` never asks, and runs the
//! hooks and MCP servers of any folder, so Atelier asks before it starts one. The
//! rules are those of Claude's own "Trust this folder?" question.
use super::claude_config_dir::{local_claude_json, remote_claude_json};
use super::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec_batch};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// A folder, and the root of its repository: the main checkout for a worktree.
#[derive(Debug, PartialEq)]
struct Place {
    folder: String,
    root: Option<String>,
}

/// With `/` between names and no `\\?\` prefix, on Windows too.
fn plain(path: &str, windows: bool) -> String {
    if !windows {
        return path.to_string();
    }
    let path = path.replace('\\', "/");
    match path.strip_prefix("//?/UNC/") {
        Some(share) => format!("//{share}"),
        None => path.strip_prefix("//?/").unwrap_or(&path).to_string(),
    }
}

fn is_same(a: &str, b: &str, windows: bool) -> bool {
    let [a, b] = [a, b].map(|p| plain(p, windows));
    let [a, b] = [&a, &b].map(|p| p.trim_end_matches('/'));
    if windows { a.to_lowercase() == b.to_lowercase() } else { a == b }
}

/// Claude asks for each repository. Outside of one, a trusted folder covers its subfolders.
fn claude_trusts(claude_json: &str, place: &Place, windows: bool) -> bool {
    let config: Value = serde_json::from_str(claude_json).unwrap_or_default();
    let Some(projects) = config["projects"].as_object() else { return false };
    let accepted = |path: &str| projects.iter().any(|(key, p)| p["hasTrustDialogAccepted"] == true && is_same(key, path, windows));
    match &place.root {
        Some(root) => accepted(root) || accepted(&place.folder),
        None => Path::new(&place.folder).ancestors().filter_map(Path::to_str).any(accepted),
    }
}

/// The main checkout of the worktree at `top`. Any folder can hold a `.git` file
/// that names a trusted repository, so the repository must name this folder too.
fn main_checkout(top: &Path) -> Option<PathBuf> {
    let link = top.join(".git");
    let text = std::fs::read_to_string(&link).ok()?;
    let git_dir = top.join(text.lines().next()?.strip_prefix("gitdir:")?.trim()).canonicalize().ok()?;
    let back = std::fs::read_to_string(git_dir.join("gitdir")).ok()?;
    if git_dir.join(back.trim()).canonicalize().ok()? != link.canonicalize().ok()? {
        return None;
    }
    let worktrees = git_dir.parent().filter(|p| p.ends_with(".git/worktrees"))?;
    Some(worktrees.parent()?.parent()?.to_path_buf())
}

fn local_place(folder: &Path) -> std::io::Result<Place> {
    let folder = folder.canonicalize()?;
    let top = folder.ancestors().find(|d| d.join(".git").symlink_metadata().is_ok());
    let root = top.map(|top| main_checkout(top).unwrap_or_else(|| top.to_path_buf()));
    let text = |path: &Path| plain(&path.to_string_lossy(), cfg!(windows));
    Ok(Place { folder: text(&folder), root: root.as_deref().map(text) })
}

/// `local_place` for a host, then Claude's config: three parts with a NUL between.
fn remote_script(folder: &str, config_dir: Option<&str>) -> String {
    format!(
        r#"cd {} || exit $?
p=$(pwd -P); [ "$p" -ef . ] || exit 1
d=$p; while [ ! -e "$d/.git" ] && [ ! -L "$d/.git" ] && [ -n "$d" ]; do d=${{d%/*}}; done
r=
if [ -e "$d/.git" ] || [ -L "$d/.git" ]; then
  r=${{d:-/}}
  if [ -f "$d/.git" ]; then
    l=$(sed -n '1s/^gitdir: *//p' "$d/.git")
    g=$(cd "$d/" && [ -n "$l" ] && cd "$l" 2>/dev/null && pwd -P)
    if [ -n "$g" ] && [ -f "$g/gitdir" ] && (cd "$g" && [ "$(cat gitdir)" -ef "$d/.git" ]); then
      case ${{g%/*}} in */.git/worktrees) r=${{g%/.git/worktrees/*}} ;; esac
    fi
  fi
fi
printf '%s\0%s\0' "$p" "$r"
cat {} 2>/dev/null || :"#,
        remote_path_arg(folder),
        remote_claude_json(config_dir)
    )
}

fn parse_remote(stdout: &[u8]) -> Option<(Place, String)> {
    let text = String::from_utf8_lossy(stdout);
    let mut parts = text.splitn(3, '\0');
    let (folder, root, config) = (parts.next()?, parts.next()?, parts.next()?);
    let root = (!root.is_empty()).then(|| root.to_string());
    Some((Place { folder: folder.to_string(), root }, config.to_string()))
}

/// The folder to ask about, `None` when the user trusts it: in Claude Code, or
/// before in a chat (`trusted`).
pub(super) fn untrusted_folder(
    host: Option<&str>,
    folder: &str,
    config_dir: Option<&str>,
    trusted: &[String],
) -> Result<Option<String>, String> {
    let windows = cfg!(windows) && host.is_none();
    let (place, claude_json) = match host {
        Some(host) => {
            let command = format!("sh -c {}", shell_quote(&remote_script(folder, config_dir)));
            let output = ssh_exec_batch(host, &command).output().map_err(|e| e.to_string())?;
            check_ssh_output(&output)?;
            parse_remote(&output.stdout).ok_or("Couldn't read whether the folder is trusted.")?
        }
        None => {
            let place = local_place(Path::new(folder)).map_err(|e| e.to_string())?;
            (place, std::fs::read_to_string(local_claude_json(config_dir)).unwrap_or_default())
        }
    };
    if claude_trusts(&claude_json, &place, windows) {
        return Ok(None);
    }
    let asked = place.root.unwrap_or(place.folder);
    Ok((!trusted.iter().any(|t| is_same(t, &asked, windows))).then_some(asked))
}

#[cfg(test)]
#[path = "chat_trust_tests.rs"]
mod tests;
