// Whole-file stage/unstage only (no hunk-level staging) — see FileDiff.staged
// and stage_git_file/unstage_git_file below.

use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::AppError;
use std::path::Path;

// Stages `path` (relative to the repo root) as `git add` would: an existing
// working-tree file is added, a locally-deleted-but-still-tracked one is
// removed from the index — `Index::add_path` errors on a missing file, so the
// two cases can't share one call.
pub(crate) fn stage_git_file_blocking(folder: &str, path: &str) -> Result<(), AppError> {
    let repo = git2::Repository::discover(folder)?;
    let mut index = repo.index()?;
    let workdir = repo.workdir().map(Path::to_path_buf).unwrap_or_else(|| Path::new(folder).to_path_buf());
    if workdir.join(path).exists() {
        index.add_path(Path::new(path))?;
    } else {
        index.remove_path(Path::new(path))?;
    }
    index.write()?;
    Ok(())
}

#[tauri::command]
pub async fn stage_git_file(folder: String, path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || stage_git_file_blocking(&folder, &path))
        .await
        .map_err(AppError::io)?
}

// Unstages `path` as `git restore --staged` would: resets the index entry
// back to HEAD's (an unborn branch has no HEAD, so a new file's index entry
// is simply dropped, matching git's own behavior).
fn unstage_git_file_blocking(folder: &str, path: &str) -> Result<(), AppError> {
    let repo = git2::Repository::discover(folder)?;
    let head = repo.head().ok().and_then(|h| h.peel(git2::ObjectType::Commit).ok());
    repo.reset_default(head.as_ref(), [path])?;
    Ok(())
}

#[tauri::command]
pub async fn unstage_git_file(folder: String, path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || unstage_git_file_blocking(&folder, &path))
        .await
        .map_err(AppError::io)?
}

fn build_stage_remote_git_file_command(folder: &str, path: &str) -> String {
    format!("git -C {} add --end-of-options {}", remote_path_arg(folder), shell_quote(path))
}

fn stage_remote_git_file_inner(host: &str, folder: &str, path: &str) -> Result<(), AppError> {
    let output = ssh_exec(host, &build_stage_remote_git_file_command(folder, path)).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)
}

#[tauri::command]
pub async fn stage_remote_git_file(host: String, folder: String, path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || stage_remote_git_file_inner(&host, &folder, &path))
        .await
        .map_err(AppError::io)?
}

fn build_unstage_remote_git_file_command(folder: &str, path: &str) -> String {
    format!("git -C {} restore --staged --end-of-options {}", remote_path_arg(folder), shell_quote(path))
}

fn unstage_remote_git_file_inner(host: &str, folder: &str, path: &str) -> Result<(), AppError> {
    let output = ssh_exec(host, &build_unstage_remote_git_file_command(folder, path)).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)
}

#[tauri::command]
pub async fn unstage_remote_git_file(host: String, folder: String, path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || unstage_remote_git_file_inner(&host, &folder, &path))
        .await
        .map_err(AppError::io)?
}

// Plain summary + optional body, matching `git commit -m <summary> -m <body>`
// (a blank line between the two) — no conventional-commit structured fields.
fn build_commit_message(summary: &str, body: Option<&str>) -> String {
    match body.map(str::trim).filter(|b| !b.is_empty()) {
        Some(body) => format!("{summary}\n\n{body}"),
        None => summary.to_string(),
    }
}

// "Nothing staged" means the index tree matches HEAD's (or, on an unborn
// branch with no HEAD yet, an empty index) — the same condition `git commit`
// itself refuses on, so surfacing it here rather than letting an identical
// commit through keeps the CLI and in-app behavior aligned.
fn commit_git_changes_blocking(folder: &str, summary: &str, body: Option<&str>) -> Result<(), AppError> {
    let repo = git2::Repository::discover(folder)?;
    // A mid-merge/rebase/cherry-pick repo needs the extra parents (MERGE_HEAD
    // etc.) folded in and its sequencer state cleared — a plain single-parent
    // commit here would silently drop that history and leave the repo stuck
    // "merging". Out of scope for a plain commit box; point the user at the
    // terminal instead of corrupting it.
    if repo.state() != git2::RepositoryState::Clean {
        return Err(AppError::git("Repository has an in-progress merge, rebase, or cherry-pick — finish it in the terminal"));
    }
    let mut index = repo.index()?;
    let tree_id = index.write_tree()?;
    let head = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let nothing_staged = match &head {
        Some(parent) => parent.tree_id() == tree_id,
        None => index.len() == 0,
    };
    if nothing_staged {
        return Err(AppError::git("Nothing staged to commit"));
    }
    let tree = repo.find_tree(tree_id)?;
    let sig = repo.signature()?;
    let message = build_commit_message(summary, body);
    let parents: Vec<&git2::Commit> = head.iter().collect();
    repo.commit(Some("HEAD"), &sig, &sig, &message, &tree, &parents)?;
    Ok(())
}

#[tauri::command]
pub async fn commit_git_changes(folder: String, summary: String, body: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || commit_git_changes_blocking(&folder, &summary, body.as_deref()))
        .await
        .map_err(AppError::io)?
}

fn build_remote_commit_command(folder: &str, summary: &str, body: Option<&str>) -> String {
    let message = build_commit_message(summary, body);
    format!("git -C {} commit -m {}", remote_path_arg(folder), shell_quote(&message))
}

// `check_ssh_output` reads stderr only, but several `git` subcommands' most
// common failure — `commit`'s "nothing to commit, working tree clean",
// `stash apply`'s merge-conflict report — goes to stdout, so falling back to
// it here (rather than the generic "ssh exited with status N") keeps the
// remote path's error as clear as the local path's dedicated checks. `op`
// names the subcommand for the final fallback only (e.g. "commit", "stash apply").
pub(crate) fn git_error_message(op: &str, stdout: &str, stderr: &str, status: impl std::fmt::Display) -> String {
    let stderr = stderr.trim();
    if !stderr.is_empty() {
        return stderr.to_string();
    }
    let stdout = stdout.trim();
    if !stdout.is_empty() {
        return stdout.to_string();
    }
    format!("git {op} exited with status {status}")
}

fn commit_remote_git_changes_inner(host: &str, folder: &str, summary: &str, body: Option<&str>) -> Result<(), AppError> {
    let output = ssh_exec(host, &build_remote_commit_command(folder, summary, body)).output().map_err(AppError::io)?;
    if output.status.success() {
        return Ok(());
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(AppError::ssh(git_error_message("commit", &stdout, &stderr, output.status)))
}

#[tauri::command]
pub async fn commit_remote_git_changes(host: String, folder: String, summary: String, body: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || commit_remote_git_changes_inner(&host, &folder, &summary, body.as_deref()))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_diff::read_git_diff_blocking;
    use crate::commands::git_status::git_statuses;
    use crate::commands::git_test_support::{diff_test_repo, set_test_identity};

    fn is_staged(folder: &str, path: &str) -> bool {
        git_statuses(folder).unwrap_or_default().by_path.get(path).is_some_and(|(_, staged)| *staged)
    }

    #[test]
    fn stage_git_file_moves_a_modified_file_into_the_index() {
        let dir = diff_test_repo("stage-modified");
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();

        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();

        assert!(is_staged(dir.to_str().unwrap(), "tracked.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn stage_git_file_stages_an_untracked_file() {
        let dir = diff_test_repo("stage-untracked");
        std::fs::write(dir.join("new_file.txt"), "brand new\n").unwrap();

        stage_git_file_blocking(dir.to_str().unwrap(), "new_file.txt").unwrap();

        assert!(is_staged(dir.to_str().unwrap(), "new_file.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn stage_git_file_stages_a_locally_deleted_file() {
        let dir = diff_test_repo("stage-deleted");
        std::fs::remove_file(dir.join("tracked.txt")).unwrap();

        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();

        assert!(is_staged(dir.to_str().unwrap(), "tracked.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unstage_git_file_moves_a_staged_change_back_to_the_worktree() {
        let dir = diff_test_repo("unstage-modified");
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();
        assert!(is_staged(dir.to_str().unwrap(), "tracked.txt"));

        unstage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();

        assert!(!is_staged(dir.to_str().unwrap(), "tracked.txt"));
        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "unstaged");
        assert!(diffs.iter().any(|f| f.path == "tracked.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unstage_git_file_drops_a_staged_new_file_from_the_index() {
        let dir = diff_test_repo("unstage-new");
        std::fs::write(dir.join("new_file.txt"), "brand new\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "new_file.txt").unwrap();
        assert!(is_staged(dir.to_str().unwrap(), "new_file.txt"));

        unstage_git_file_blocking(dir.to_str().unwrap(), "new_file.txt").unwrap();

        assert!(!is_staged(dir.to_str().unwrap(), "new_file.txt"));
        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        let entry = diffs.iter().find(|f| f.path == "new_file.txt").unwrap();
        assert_eq!(entry.status, "?");
        assert!(!entry.staged);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn stage_git_file_blocking_errors_on_a_non_repo() {
        let dir = std::env::temp_dir().join(format!(
            "atelier-stage-non-repo-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let result = stage_git_file_blocking(dir.to_str().unwrap(), "nope.txt");
        assert!(result.is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn stage_remote_git_file_inner_returns_err_for_unreachable_host() {
        let result = stage_remote_git_file_inner("nonexistent-host-for-test", "/tmp", "a.txt");
        assert!(result.is_err());
    }

    #[test]
    fn unstage_remote_git_file_inner_returns_err_for_unreachable_host() {
        let result = unstage_remote_git_file_inner("nonexistent-host-for-test", "/tmp", "a.txt");
        assert!(result.is_err());
    }

    #[test]
    fn build_stage_remote_git_file_command_quotes_the_path_and_guards_a_leading_dash() {
        let cmd = build_stage_remote_git_file_command("/home/user/project", "-weird.txt");
        assert_eq!(cmd, "git -C '/home/user/project' add --end-of-options '-weird.txt'");
    }

    #[test]
    fn build_unstage_remote_git_file_command_quotes_the_path() {
        let cmd = build_unstage_remote_git_file_command("/home/user/project", "src/a.rs");
        assert_eq!(cmd, "git -C '/home/user/project' restore --staged --end-of-options 'src/a.rs'");
    }

    #[test]
    fn build_stage_remote_git_file_command_escapes_a_single_quote_in_the_path() {
        let cmd = build_stage_remote_git_file_command("/repo", "it's.txt");
        assert_eq!(cmd, "git -C '/repo' add --end-of-options 'it'\\''s.txt'");
    }

    #[test]
    fn commit_git_changes_commits_staged_changes() {
        let dir = diff_test_repo("commit-success");
        set_test_identity(&dir);
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();

        commit_git_changes_blocking(dir.to_str().unwrap(), "Update tracked file", None).unwrap();

        let repo = git2::Repository::open(&dir).unwrap();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.message(), Some("Update tracked file"));
        assert!(!is_staged(dir.to_str().unwrap(), "tracked.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_git_changes_combines_summary_and_body() {
        let dir = diff_test_repo("commit-body");
        set_test_identity(&dir);
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();

        commit_git_changes_blocking(dir.to_str().unwrap(), "Summary line", Some("Body details")).unwrap();

        let repo = git2::Repository::open(&dir).unwrap();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.message(), Some("Summary line\n\nBody details"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_git_changes_errors_when_nothing_is_staged() {
        let dir = diff_test_repo("commit-empty-stage");
        set_test_identity(&dir);

        let result = commit_git_changes_blocking(dir.to_str().unwrap(), "Nothing to commit", None);

        assert!(result.is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_git_changes_errors_when_repo_is_mid_merge() {
        let dir = diff_test_repo("commit-mid-merge");
        set_test_identity(&dir);
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();
        let repo = git2::Repository::open(&dir).unwrap();
        let head_oid = repo.head().unwrap().target().unwrap();
        std::fs::write(dir.join(".git").join("MERGE_HEAD"), format!("{head_oid}\n")).unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::Merge);

        let result = commit_git_changes_blocking(dir.to_str().unwrap(), "Should be blocked", None);

        assert!(result.is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_git_changes_errors_when_staged_change_matches_head() {
        let dir = diff_test_repo("commit-noop-stage");
        set_test_identity(&dir);
        // Write the same content back and stage it — the index tree ends up
        // identical to HEAD's, matching `git commit`'s own "nothing to commit".
        std::fs::write(dir.join("tracked.txt"), "line one\nline two\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();

        let result = commit_git_changes_blocking(dir.to_str().unwrap(), "No-op", None);

        assert!(result.is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn build_commit_message_omits_blank_body() {
        assert_eq!(build_commit_message("Summary", None), "Summary");
        assert_eq!(build_commit_message("Summary", Some("   ")), "Summary");
    }

    #[test]
    fn build_commit_message_joins_summary_and_body_with_a_blank_line() {
        assert_eq!(build_commit_message("Summary", Some("Body")), "Summary\n\nBody");
    }

    #[test]
    fn build_remote_commit_command_quotes_the_message() {
        let cmd = build_remote_commit_command("/repo", "Fix bug", None);
        assert_eq!(cmd, "git -C '/repo' commit -m 'Fix bug'");
    }

    #[test]
    fn build_remote_commit_command_includes_body_in_the_quoted_message() {
        let cmd = build_remote_commit_command("/repo", "Fix bug", Some("Details here"));
        assert_eq!(cmd, "git -C '/repo' commit -m 'Fix bug\n\nDetails here'");
    }

    #[test]
    fn commit_remote_git_changes_inner_returns_err_for_unreachable_host() {
        let result = commit_remote_git_changes_inner("nonexistent-host-for-test", "/tmp", "msg", None);
        assert!(result.is_err());
    }

    #[test]
    fn git_error_message_prefers_stderr_when_present() {
        assert_eq!(git_error_message("commit", "nothing to commit\n", "fatal: bad\n", 1), "fatal: bad");
    }

    #[test]
    fn git_error_message_falls_back_to_stdout_when_stderr_is_empty() {
        assert_eq!(
            git_error_message("commit", "nothing to commit, working tree clean\n", "", 1),
            "nothing to commit, working tree clean",
        );
    }

    #[test]
    fn git_error_message_falls_back_to_status_using_the_given_op_label() {
        assert_eq!(git_error_message("commit", "", "", 1), "git commit exited with status 1");
        assert_eq!(git_error_message("stash apply", "", "", 1), "git stash apply exited with status 1");
    }

    #[test]
    fn git_error_message_prefers_stdout_conflict_report_over_a_generic_stash_apply_failure() {
        assert_eq!(
            git_error_message("stash apply", "CONFLICT (content): Merge conflict in tracked.txt\n", "", 1),
            "CONFLICT (content): Merge conflict in tracked.txt",
        );
    }
}
