use crate::commands::git_backend::{discover_repo, read_remote_git};
use crate::commands::git_commit_ops::git_error_message;
use crate::commands::ssh::{remote_path_arg, shell_quote, ssh_exec};
use crate::AppError;
use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitStashInfo {
    pub index: usize,
    pub message: String,
}

// `Repository::stash_foreach` visits stashes newest-first (index 0 = most
// recent), matching `git stash list`'s own ordering — callers can address a
// stash by that index the same way `stash@{N}` does on the CLI.
fn list_git_stashes_blocking(folder: &str) -> Result<Vec<GitStashInfo>, AppError> {
    let Some(mut repo) = discover_repo(folder)? else { return Ok(Vec::new()) };
    let mut stashes = Vec::new();
    repo.stash_foreach(|index, message, _oid| {
        stashes.push(GitStashInfo { index, message: message.to_string() });
        true
    })?;
    Ok(stashes)
}

#[tauri::command]
pub async fn list_git_stashes(folder: String) -> Result<Vec<GitStashInfo>, AppError> {
    tauri::async_runtime::spawn_blocking(move || list_git_stashes_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

fn create_git_stash_blocking(folder: &str, message: Option<&str>) -> Result<(), AppError> {
    let mut repo = git2::Repository::discover(folder)?;
    let sig = repo.signature()?;
    repo.stash_save2(&sig, message, None)?;
    Ok(())
}

#[tauri::command]
pub async fn create_git_stash(folder: String, message: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || create_git_stash_blocking(&folder, message.as_deref()))
        .await
        .map_err(AppError::io)?
}

fn apply_git_stash_blocking(folder: &str, index: usize) -> Result<(), AppError> {
    let mut repo = git2::Repository::discover(folder)?;
    repo.stash_apply(index, None)?;
    Ok(())
}

#[tauri::command]
pub async fn apply_git_stash(folder: String, index: usize) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || apply_git_stash_blocking(&folder, index))
        .await
        .map_err(AppError::io)?
}

fn drop_git_stash_blocking(folder: &str, index: usize) -> Result<(), AppError> {
    let mut repo = git2::Repository::discover(folder)?;
    repo.stash_drop(index)?;
    Ok(())
}

#[tauri::command]
pub async fn drop_git_stash(folder: String, index: usize) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || drop_git_stash_blocking(&folder, index))
        .await
        .map_err(AppError::io)?
}

// Parses `git stash list --format=%gd%x09%s` — one record per line, a
// `stash@{N}` selector and its subject joined by a tab. The subject is git's
// own formatting of the stash (its custom message, or the default "WIP on
// <branch>: <short-hash> <summary>"), matching what `stash_foreach`'s
// `message` reports locally.
fn parse_remote_git_stashes(text: &str) -> Vec<GitStashInfo> {
    text.lines()
        .filter_map(|line| {
            let (selector, message) = line.split_once('\t')?;
            let index_str = selector.strip_prefix("stash@{")?.strip_suffix('}')?;
            let index = index_str.parse().ok()?;
            Some(GitStashInfo { index, message: message.to_string() })
        })
        .collect()
}

fn list_remote_git_stashes_inner(host: &str, folder: &str) -> Result<Vec<GitStashInfo>, AppError> {
    let cmd = format!("git -C {} stash list --format=%gd%x09%s", remote_path_arg(folder));
    Ok(parse_remote_git_stashes(&read_remote_git(host, folder, &cmd)?))
}

#[tauri::command]
pub async fn list_remote_git_stashes(host: String, folder: String) -> Result<Vec<GitStashInfo>, AppError> {
    tauri::async_runtime::spawn_blocking(move || list_remote_git_stashes_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn build_remote_stash_push_command(folder: &str, message: Option<&str>) -> String {
    match message {
        Some(message) => {
            format!("git -C {} stash push -m {}", remote_path_arg(folder), shell_quote(message))
        }
        None => format!("git -C {} stash push", remote_path_arg(folder)),
    }
}

// `git stash push` on a clean working tree exits 0 and prints this exact
// line to stdout rather than failing — `check_ssh_output` only inspects the
// exit status, so without this check a no-op push would look like a
// successful stash and the caller would clear its form and refresh as if
// something had been stashed, unlike the local git2 path which errors here.
fn is_stash_push_noop(stdout: &str) -> bool {
    stdout.trim() == "No local changes to save"
}

fn create_remote_git_stash_inner(host: &str, folder: &str, message: Option<&str>) -> Result<(), AppError> {
    let output = ssh_exec(host, &build_remote_stash_push_command(folder, message)).output().map_err(AppError::io)?;
    if !output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::ssh(git_error_message("stash push", &stdout, &stderr, output.status)));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    if is_stash_push_noop(&stdout) {
        return Err(AppError::ssh("No local changes to save"));
    }
    Ok(())
}

#[tauri::command]
pub async fn create_remote_git_stash(host: String, folder: String, message: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || create_remote_git_stash_inner(&host, &folder, message.as_deref()))
        .await
        .map_err(AppError::io)?
}

fn apply_remote_git_stash_inner(host: &str, folder: &str, index: usize) -> Result<(), AppError> {
    let cmd = format!("git -C {} stash apply stash@{{{index}}}", remote_path_arg(folder));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    if output.status.success() {
        return Ok(());
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(AppError::ssh(git_error_message("stash apply", &stdout, &stderr, output.status)))
}

#[tauri::command]
pub async fn apply_remote_git_stash(host: String, folder: String, index: usize) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || apply_remote_git_stash_inner(&host, &folder, index))
        .await
        .map_err(AppError::io)?
}

fn drop_remote_git_stash_inner(host: &str, folder: &str, index: usize) -> Result<(), AppError> {
    let cmd = format!("git -C {} stash drop stash@{{{index}}}", remote_path_arg(folder));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    if output.status.success() {
        return Ok(());
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(AppError::ssh(git_error_message("stash drop", &stdout, &stderr, output.status)))
}

#[tauri::command]
pub async fn drop_remote_git_stash(host: String, folder: String, index: usize) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || drop_remote_git_stash_inner(&host, &folder, index))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_diff::read_git_diff_blocking;
    use crate::commands::git_test_support::{diff_test_repo, set_test_identity};

    #[test]
    fn create_git_stash_moves_changes_into_a_stash_entry() {
        let dir = diff_test_repo("stash-create");
        set_test_identity(&dir);
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();

        create_git_stash_blocking(dir.to_str().unwrap(), Some("wip work")).unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        assert!(diffs.is_empty());
        let stashes = list_git_stashes_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(stashes.len(), 1);
        assert_eq!(stashes[0].index, 0);
        assert!(stashes[0].message.contains("wip work"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn create_git_stash_without_a_message_uses_the_default_subject() {
        let dir = diff_test_repo("stash-create-no-message");
        set_test_identity(&dir);
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();

        create_git_stash_blocking(dir.to_str().unwrap(), None).unwrap();

        let stashes = list_git_stashes_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(stashes.len(), 1);
        assert!(!stashes[0].message.is_empty());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn create_git_stash_errors_when_nothing_to_stash() {
        let dir = diff_test_repo("stash-create-empty");
        set_test_identity(&dir);

        let result = create_git_stash_blocking(dir.to_str().unwrap(), None);

        assert!(result.is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn list_git_stashes_on_non_repo_yields_empty() {
        let dir = std::env::temp_dir().join(format!(
            "atelier-stash-list-non-repo-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(list_git_stashes_blocking(dir.to_str().unwrap()).unwrap().is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_git_stash_restores_changes_to_the_working_tree() {
        let dir = diff_test_repo("stash-apply");
        set_test_identity(&dir);
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        create_git_stash_blocking(dir.to_str().unwrap(), None).unwrap();
        assert!(read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files.is_empty());

        apply_git_stash_blocking(dir.to_str().unwrap(), 0).unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "tracked.txt");
        // Apply, unlike pop, leaves the stash entry in place for an explicit drop.
        assert_eq!(list_git_stashes_blocking(dir.to_str().unwrap()).unwrap().len(), 1);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_git_stash_errors_on_an_unknown_index() {
        let dir = diff_test_repo("stash-apply-missing");
        set_test_identity(&dir);

        let result = apply_git_stash_blocking(dir.to_str().unwrap(), 0);

        assert!(result.is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn drop_git_stash_removes_the_entry() {
        let dir = diff_test_repo("stash-drop");
        set_test_identity(&dir);
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        create_git_stash_blocking(dir.to_str().unwrap(), None).unwrap();
        assert_eq!(list_git_stashes_blocking(dir.to_str().unwrap()).unwrap().len(), 1);

        drop_git_stash_blocking(dir.to_str().unwrap(), 0).unwrap();

        assert!(list_git_stashes_blocking(dir.to_str().unwrap()).unwrap().is_empty());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn drop_git_stash_errors_on_an_unknown_index() {
        let dir = diff_test_repo("stash-drop-missing");
        set_test_identity(&dir);

        let result = drop_git_stash_blocking(dir.to_str().unwrap(), 0);

        assert!(result.is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn parse_remote_git_stashes_parses_selector_and_subject() {
        let text = "stash@{0}\tWIP on main: 1234567 latest\nstash@{1}\tOn main: custom message\n";
        let stashes = parse_remote_git_stashes(text);
        assert_eq!(
            stashes,
            vec![
                GitStashInfo { index: 0, message: "WIP on main: 1234567 latest".to_string() },
                GitStashInfo { index: 1, message: "On main: custom message".to_string() },
            ]
        );
    }

    #[test]
    fn parse_remote_git_stashes_on_empty_output_yields_empty() {
        assert!(parse_remote_git_stashes("").is_empty());
    }

    #[test]
    fn parse_remote_git_stashes_skips_malformed_lines_rather_than_panicking() {
        let text = "stash@{0}\tgood entry\n\
                     no tab in this line\n\
                     stash@{oops}\tnon numeric index\n\
                     missingclosingbrace\tbad selector\n\
                     \n\
                     stash@{1}\tanother good entry\n";
        assert_eq!(
            parse_remote_git_stashes(text),
            vec![
                GitStashInfo { index: 0, message: "good entry".to_string() },
                GitStashInfo { index: 1, message: "another good entry".to_string() },
            ]
        );
    }

    #[test]
    fn is_stash_push_noop_detects_gits_no_op_message() {
        assert!(is_stash_push_noop("No local changes to save\n"));
        assert!(is_stash_push_noop("No local changes to save"));
        assert!(!is_stash_push_noop("Saved working directory and index state WIP on main\n"));
        assert!(!is_stash_push_noop(""));
    }

    #[test]
    fn build_remote_stash_push_command_without_a_message() {
        assert_eq!(build_remote_stash_push_command("/repo", None), "git -C '/repo' stash push");
    }

    #[test]
    fn build_remote_stash_push_command_quotes_the_message() {
        assert_eq!(
            build_remote_stash_push_command("/repo", Some("wip work")),
            "git -C '/repo' stash push -m 'wip work'",
        );
    }

    #[test]
    fn list_remote_git_stashes_inner_returns_err_for_unreachable_host() {
        let result = list_remote_git_stashes_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn create_remote_git_stash_inner_returns_err_for_unreachable_host() {
        let result = create_remote_git_stash_inner("nonexistent-host-for-test", "/tmp", None);
        assert!(result.is_err());
    }

    #[test]
    fn apply_remote_git_stash_inner_returns_err_for_unreachable_host() {
        let result = apply_remote_git_stash_inner("nonexistent-host-for-test", "/tmp", 0);
        assert!(result.is_err());
    }

    #[test]
    fn drop_remote_git_stash_inner_returns_err_for_unreachable_host() {
        let result = drop_remote_git_stash_inner("nonexistent-host-for-test", "/tmp", 0);
        assert!(result.is_err());
    }

    #[test]
    fn list_git_stashes_reports_a_broken_repository() {
        let dir = crate::commands::git_test_support::broken_repo("stash-broken");
        assert!(list_git_stashes_blocking(dir.to_str().unwrap()).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
