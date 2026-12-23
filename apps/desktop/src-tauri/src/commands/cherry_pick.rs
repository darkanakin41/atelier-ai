// Cherry-pick a single commit onto the current branch (#438). Mirrors
// rebase.rs's pattern (#437) almost exactly: both drive a REAL git operation
// non-interactively so git itself owns the on-disk in-progress state —
// `.git/CHERRY_PICK_HEAD` here, rather than anything Atelier persists — which
// is what makes "detect and resume a mid-cherry-pick state after an Atelier
// restart" free, the same way `rebase_state_from_repo` reads `rebase-merge`/
// `rebase-apply`. A conflicting cherry-pick leaves the real cherry-pick
// paused; the frontend detects that via `conflicted` and hands off to the
// shared `commands::conflict_resolution` pick-a-side UI unchanged, then calls
// `continue_git_cherry_pick` once resolved.
use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::commands::git_commit_ops::git_error_message;
use crate::commands::git_backend::discover_repo;
use crate::commands::git_sync::{
    dirty_working_tree, folder_git_command, index_has_conflicts, remote_working_tree_dirty, run_local_git,
    GitPauseState,
};
use crate::AppError;

/// Same `{ in_progress, conflicted }` shape `rebase.rs`'s `RebaseState` uses —
/// both alias the shared `GitPauseState` (see git_sync.rs).
pub type CherryPickState = GitPauseState;

/// Defense in depth: `commit_id` is free text the operator picks from the
/// Commits list, but a caller could in principle pass anything. Every call
/// site here rejects a `-`-leading value explicitly before it ever reaches
/// `git cherry-pick <commit_id>` in argv/command-string position, rather than
/// relying on argument ordering to make it unreachable as an option (the
/// security finding from #437's review).
fn reject_option_like_commit_id(commit_id: &str) -> Result<(), AppError> {
    if commit_id.starts_with('-') {
        return Err(AppError::parse("Commit id can't start with '-'."));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Local (git2 for state, real `git cherry-pick` subprocess to apply)
// ---------------------------------------------------------------------------

/// Reads git's OWN on-disk cherry-pick state — `<gitdir>/CHERRY_PICK_HEAD` —
/// rather than any state Atelier persists itself, matching
/// `rebase_state_from_repo`.
fn cherry_pick_state_from_repo(folder: &str) -> Result<CherryPickState, AppError> {
    let Some(repo) = discover_repo(folder)? else { return Ok(CherryPickState::default()) };
    let in_progress = repo.path().join("CHERRY_PICK_HEAD").is_file();
    Ok(CherryPickState { in_progress, conflicted: index_has_conflicts(&repo)? })
}

fn git_cherry_pick_state_blocking(folder: &str) -> Result<CherryPickState, AppError> {
    cherry_pick_state_from_repo(folder)
}

#[tauri::command]
pub async fn git_cherry_pick_state(folder: String) -> Result<CherryPickState, AppError> {
    tauri::async_runtime::spawn_blocking(move || git_cherry_pick_state_blocking(&folder)).await.map_err(AppError::io)?
}

fn cherry_pick_git_commit_blocking(folder: &str, commit_id: &str) -> Result<CherryPickState, AppError> {
    reject_option_like_commit_id(commit_id)?;
    let repo = git2::Repository::discover(folder)?;

    if cherry_pick_state_from_repo(folder)?.in_progress {
        return Err(AppError::new("cherry_pick_in_progress", "A cherry-pick is already in progress — continue or abort it first."));
    }
    if dirty_working_tree(&repo)? {
        return Err(AppError::new("dirty_working_tree", "Commit or stash your changes before cherry-picking."));
    }

    // `--end-of-options` is defense in depth alongside `reject_option_like_commit_id`
    // above (not load-bearing alone, since `Command::arg` never invokes a
    // shell — but it keeps the local and remote paths' hardening consistent).
    let output = folder_git_command(folder, &["cherry-pick", "--end-of-options", commit_id])
        .env("GIT_EDITOR", "true")
        .output()
        .map_err(AppError::io)?;

    let state = cherry_pick_state_from_repo(folder)?;
    if !output.status.success() && !state.conflicted {
        // A non-zero exit that left the cherry-pick in progress but *not* on a
        // plain conflict (an empty pick, a failing hook, ...) still needs its
        // message surfaced — mirrors apply_git_rebase_blocking's same case.
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::git(git_error_message("cherry-pick", &stdout, &stderr, output.status)));
    }
    Ok(state)
}

#[tauri::command]
pub async fn cherry_pick_git_commit(folder: String, commit_id: String) -> Result<CherryPickState, AppError> {
    tauri::async_runtime::spawn_blocking(move || cherry_pick_git_commit_blocking(&folder, &commit_id))
        .await
        .map_err(AppError::io)?
}

fn continue_git_cherry_pick_blocking(folder: &str) -> Result<CherryPickState, AppError> {
    let existing = cherry_pick_state_from_repo(folder)?;
    if !existing.in_progress {
        return Err(AppError::new("no_cherry_pick_in_progress", "No cherry-pick is in progress."));
    }
    if existing.conflicted {
        return Err(AppError::new("unresolved_conflicts", "Resolve the remaining conflicts before continuing."));
    }

    let output =
        folder_git_command(folder, &["cherry-pick", "--continue"]).env("GIT_EDITOR", "true").output().map_err(AppError::io)?;

    let state = cherry_pick_state_from_repo(folder)?;
    if !output.status.success() && !state.conflicted {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::git(git_error_message("cherry-pick --continue", &stdout, &stderr, output.status)));
    }
    Ok(state)
}

#[tauri::command]
pub async fn continue_git_cherry_pick(folder: String) -> Result<CherryPickState, AppError> {
    tauri::async_runtime::spawn_blocking(move || continue_git_cherry_pick_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

// Restores HEAD/the index to exactly where they stood before the cherry-pick
// started (git's own guarantee) — mirrors abort_git_rebase_blocking.
fn abort_git_cherry_pick_blocking(folder: &str) -> Result<(), AppError> {
    run_local_git(folder, "cherry-pick --abort", &["cherry-pick", "--abort"])
}

#[tauri::command]
pub async fn abort_git_cherry_pick(folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || abort_git_cherry_pick_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

// ---------------------------------------------------------------------------
// Remote (SSH text channel — scripted `git cherry-pick` equivalent)
// ---------------------------------------------------------------------------

/// One combined round trip: line 1 is `in_progress`/`idle` (does
/// `<gitdir>/CHERRY_PICK_HEAD` exist), line 2 is `conflicted`/`clean` (does
/// `git ls-files -u` report any unmerged path) — mirrors
/// `remote_rebase_state_command`, including its `--absolute-git-dir` (not
/// `--git-path`, which prints a path relative to wherever git resolved its
/// worktree from — see rebase.rs's doc comment for the empirically-verified
/// reason) and its `|| exit 1` on a failed git-dir resolution, so a genuinely
/// broken repo can't be misread as the "idle"/"clean" state that unlocks
/// starting a new cherry-pick.
fn remote_cherry_pick_state_command(folder: &str) -> String {
    let f = remote_path_arg(folder);
    format!(
        "g=$(git -C {f} rev-parse --absolute-git-dir) || exit 1; \
         if [ -f \"$g/CHERRY_PICK_HEAD\" ]; then echo in_progress; else echo idle; fi; \
         if [ -n \"$(git -C {f} ls-files -u)\" ]; then echo conflicted; else echo clean; fi"
    )
}

fn parse_remote_cherry_pick_state(text: &str) -> CherryPickState {
    let mut lines = text.lines();
    let in_progress = lines.next().map(|l| l.trim() == "in_progress").unwrap_or(false);
    let conflicted = lines.next().map(|l| l.trim() == "conflicted").unwrap_or(false);
    CherryPickState { in_progress, conflicted }
}

fn remote_git_cherry_pick_state_inner(host: &str, folder: &str) -> Result<CherryPickState, AppError> {
    let output = ssh_exec(host, &remote_cherry_pick_state_command(folder)).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(parse_remote_cherry_pick_state(&String::from_utf8_lossy(&output.stdout)))
}

#[tauri::command]
pub async fn remote_git_cherry_pick_state(host: String, folder: String) -> Result<CherryPickState, AppError> {
    tauri::async_runtime::spawn_blocking(move || remote_git_cherry_pick_state_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

// `--end-of-options` guards the commit id positional against being parsed as
// an option — defense in depth alongside `reject_option_like_commit_id`,
// matching `build_remote_checkout_command`'s convention elsewhere in this
// crate. `shell_quote` protects against shell metacharacter injection through
// the SSH text channel itself.
fn build_remote_cherry_pick_command(folder: &str, commit_id: &str) -> String {
    format!(
        "GIT_EDITOR=true git -C {f} cherry-pick --end-of-options {c}",
        f = remote_path_arg(folder),
        c = shell_quote(commit_id),
    )
}

fn cherry_pick_remote_git_commit_inner(host: &str, folder: &str, commit_id: &str) -> Result<CherryPickState, AppError> {
    reject_option_like_commit_id(commit_id)?;
    if remote_git_cherry_pick_state_inner(host, folder)?.in_progress {
        return Err(AppError::new("cherry_pick_in_progress", "A cherry-pick is already in progress — continue or abort it first."));
    }
    if remote_working_tree_dirty(host, folder)? {
        return Err(AppError::new("dirty_working_tree", "Commit or stash your changes before cherry-picking."));
    }

    let output = ssh_exec(host, &build_remote_cherry_pick_command(folder, commit_id)).output().map_err(AppError::io)?;

    let state = remote_git_cherry_pick_state_inner(host, folder)?;
    if !output.status.success() && !state.conflicted {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::ssh(git_error_message("cherry-pick", &stdout, &stderr, output.status)));
    }
    Ok(state)
}

#[tauri::command]
pub async fn cherry_pick_remote_git_commit(host: String, folder: String, commit_id: String) -> Result<CherryPickState, AppError> {
    tauri::async_runtime::spawn_blocking(move || cherry_pick_remote_git_commit_inner(&host, &folder, &commit_id))
        .await
        .map_err(AppError::io)?
}

fn continue_remote_git_cherry_pick_inner(host: &str, folder: &str) -> Result<CherryPickState, AppError> {
    let existing = remote_git_cherry_pick_state_inner(host, folder)?;
    if !existing.in_progress {
        return Err(AppError::new("no_cherry_pick_in_progress", "No cherry-pick is in progress."));
    }
    if existing.conflicted {
        return Err(AppError::new("unresolved_conflicts", "Resolve the remaining conflicts before continuing."));
    }

    let cmd = format!("GIT_EDITOR=true git -C {} cherry-pick --continue", remote_path_arg(folder));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;

    let state = remote_git_cherry_pick_state_inner(host, folder)?;
    if !output.status.success() && !state.conflicted {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::ssh(git_error_message("cherry-pick --continue", &stdout, &stderr, output.status)));
    }
    Ok(state)
}

#[tauri::command]
pub async fn continue_remote_git_cherry_pick(host: String, folder: String) -> Result<CherryPickState, AppError> {
    tauri::async_runtime::spawn_blocking(move || continue_remote_git_cherry_pick_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn abort_remote_git_cherry_pick_inner(host: &str, folder: &str) -> Result<(), AppError> {
    let cmd = format!("git -C {} cherry-pick --abort", remote_path_arg(folder));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)
}

#[tauri::command]
pub async fn abort_remote_git_cherry_pick(host: String, folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || abort_remote_git_cherry_pick_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_support::set_test_identity;
    use std::path::{Path, PathBuf};

    fn test_repo_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atelier-cherry-pick-test-{}-{}-{:?}",
            tag,
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn commit_file(repo: &git2::Repository, dir: &Path, name: &str, content: &str, message: &str) -> git2::Oid {
        std::fs::write(dir.join(name), content).unwrap();
        let sig = git2::Signature::now("Test", "test@example.com").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new(name)).unwrap();
        let tree_id = index.write_tree().unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
        let parents: Vec<&git2::Commit> = parent.iter().collect();
        repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &parents).unwrap()
    }

    fn cli_available() -> bool {
        std::process::Command::new("git").arg("--version").output().map(|o| o.status.success()).unwrap_or(false)
    }

    fn history_messages(dir: &Path) -> Vec<String> {
        let repo = git2::Repository::discover(dir).unwrap();
        let mut walk = repo.revwalk().unwrap();
        walk.push_head().unwrap();
        walk.map(|oid| repo.find_commit(oid.unwrap()).unwrap().summary().unwrap().to_string()).collect()
    }

    fn history_hashes(dir: &Path) -> Vec<String> {
        let repo = git2::Repository::discover(dir).unwrap();
        let mut walk = repo.revwalk().unwrap();
        walk.push_head().unwrap();
        walk.map(|oid| oid.unwrap().to_string()).collect()
    }

    #[test]
    fn reject_option_like_commit_id_rejects_a_leading_dash() {
        assert!(reject_option_like_commit_id("-exec=x").is_err());
        assert!(reject_option_like_commit_id("--force").is_err());
    }

    #[test]
    fn reject_option_like_commit_id_accepts_ordinary_hashes() {
        assert!(reject_option_like_commit_id("abcdef0").is_ok());
        assert!(reject_option_like_commit_id("HEAD~2").is_ok());
    }

    #[test]
    fn parse_remote_cherry_pick_state_reads_both_lines() {
        assert_eq!(parse_remote_cherry_pick_state("in_progress\nconflicted\n"), CherryPickState { in_progress: true, conflicted: true });
        assert_eq!(parse_remote_cherry_pick_state("idle\nclean\n"), CherryPickState { in_progress: false, conflicted: false });
    }

    #[test]
    fn parse_remote_cherry_pick_state_defaults_on_empty_output() {
        assert_eq!(parse_remote_cherry_pick_state(""), CherryPickState::default());
    }

    #[test]
    fn remote_cherry_pick_state_command_checks_the_marker_and_conflicts() {
        let cmd = remote_cherry_pick_state_command("/srv/app");
        assert!(cmd.contains("CHERRY_PICK_HEAD"));
        assert!(cmd.contains("ls-files -u"));
        assert!(cmd.contains("--absolute-git-dir"));
        assert!(cmd.contains("|| exit 1"), "{cmd}");
    }

    #[test]
    fn build_remote_cherry_pick_command_wires_end_of_options_and_quotes_the_commit() {
        let cmd = build_remote_cherry_pick_command("/srv/app", "abc123");
        assert!(cmd.contains("GIT_EDITOR=true"));
        assert!(cmd.contains("cherry-pick --end-of-options 'abc123'"), "{cmd}");
    }

    #[test]
    fn git_cherry_pick_state_blocking_reports_idle_for_a_clean_repo() {
        let dir = test_repo_dir("state-idle");
        let repo = git2::Repository::init(&dir).unwrap();
        commit_file(&repo, &dir, "f.txt", "a\n", "base");
        assert_eq!(git_cherry_pick_state_blocking(dir.to_str().unwrap()).unwrap(), CherryPickState::default());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cherry_pick_git_commit_blocking_rejects_an_option_like_commit_id() {
        let dir = test_repo_dir("rejects-option-id");
        let repo = git2::Repository::init(&dir).unwrap();
        commit_file(&repo, &dir, "f.txt", "a\n", "base");
        let err = cherry_pick_git_commit_blocking(dir.to_str().unwrap(), "--exec=touch x").unwrap_err();
        assert_eq!(err.code, "parse_error");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cherry_pick_git_commit_blocking_applies_a_clean_commit() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("clean");
        let repo = git2::Repository::init(&dir).unwrap();
        set_test_identity(&dir);
        commit_file(&repo, &dir, "a.txt", "a\n", "base");
        let main_branch = repo.head().unwrap().name().unwrap().to_string();

        // The commit to cherry-pick lives on a side branch untouched by main.
        repo.branch("side", &repo.head().unwrap().peel_to_commit().unwrap(), false).unwrap();
        repo.set_head("refs/heads/side").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        let target = commit_file(&repo, &dir, "b.txt", "b\n", "add b");

        repo.set_head(&main_branch).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();

        let folder = dir.to_str().unwrap();
        let state = cherry_pick_git_commit_blocking(folder, &target.to_string()).unwrap();
        assert!(!state.in_progress, "a clean cherry-pick should complete without pausing");
        assert!(!state.conflicted);

        let messages = history_messages(&dir);
        assert_eq!(messages, vec!["add b", "base"]);
        assert!(dir.join("b.txt").exists());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cherry_pick_git_commit_blocking_pauses_on_conflict_and_state_reflects_it() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("conflict");
        let repo = git2::Repository::init(&dir).unwrap();
        commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let main_branch = repo.head().unwrap().name().unwrap().to_string();

        repo.branch("side", &repo.head().unwrap().peel_to_commit().unwrap(), false).unwrap();
        repo.set_head("refs/heads/side").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        let target = commit_file(&repo, &dir, "f.txt", "line1\nside change\n", "side edit");

        repo.set_head(&main_branch).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        // A conflicting edit to the same line on main.
        commit_file(&repo, &dir, "f.txt", "line1\nmain change\n", "main edit");

        let folder = dir.to_str().unwrap();
        let state = cherry_pick_git_commit_blocking(folder, &target.to_string()).unwrap();
        assert!(state.in_progress, "a conflicting cherry-pick should pause");
        assert!(state.conflicted);

        // A fresh read (simulating a new Atelier process after a restart) must
        // see the same state purely from disk.
        let resumed = git_cherry_pick_state_blocking(folder).unwrap();
        assert_eq!(resumed, state);

        abort_git_cherry_pick_blocking(folder).unwrap();
        let after_abort = git_cherry_pick_state_blocking(folder).unwrap();
        assert!(!after_abort.in_progress);
        assert!(!after_abort.conflicted);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn abort_git_cherry_pick_blocking_restores_the_pre_cherry_pick_head() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("abort-restores-head");
        let repo = git2::Repository::init(&dir).unwrap();
        commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let main_branch = repo.head().unwrap().name().unwrap().to_string();

        repo.branch("side", &repo.head().unwrap().peel_to_commit().unwrap(), false).unwrap();
        repo.set_head("refs/heads/side").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        let target = commit_file(&repo, &dir, "f.txt", "line1\nside change\n", "side edit");

        repo.set_head(&main_branch).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        commit_file(&repo, &dir, "f.txt", "line1\nmain change\n", "main edit");
        let before = history_hashes(&dir);

        let folder = dir.to_str().unwrap();
        let state = cherry_pick_git_commit_blocking(folder, &target.to_string()).unwrap();
        assert!(state.in_progress);

        abort_git_cherry_pick_blocking(folder).unwrap();

        let after = history_hashes(&dir);
        assert_eq!(before, after, "abort must restore the exact pre-cherry-pick history");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn continue_git_cherry_pick_blocking_resumes_after_a_resolved_conflict() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("continue-resumes");
        let repo = git2::Repository::init(&dir).unwrap();
        set_test_identity(&dir);
        commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let main_branch = repo.head().unwrap().name().unwrap().to_string();

        repo.branch("side", &repo.head().unwrap().peel_to_commit().unwrap(), false).unwrap();
        repo.set_head("refs/heads/side").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        let target = commit_file(&repo, &dir, "f.txt", "line1\nside change\n", "side edit");

        repo.set_head(&main_branch).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        commit_file(&repo, &dir, "f.txt", "line1\nmain change\n", "main edit");

        let folder = dir.to_str().unwrap();
        let state = cherry_pick_git_commit_blocking(folder, &target.to_string()).unwrap();
        assert!(state.conflicted);

        std::fs::write(dir.join("f.txt"), "line1\nresolved\n").unwrap();
        {
            let repo = git2::Repository::discover(&dir).unwrap();
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("f.txt")).unwrap();
            index.write().unwrap();
        }
        let state = continue_git_cherry_pick_blocking(folder).unwrap();
        assert!(!state.in_progress, "resolving the conflict should let the cherry-pick finish");

        let messages = history_messages(&dir);
        assert_eq!(messages[0], "side edit");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn continue_git_cherry_pick_blocking_errors_when_conflicts_remain_unresolved() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("continue-unresolved");
        let repo = git2::Repository::init(&dir).unwrap();
        commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let main_branch = repo.head().unwrap().name().unwrap().to_string();

        repo.branch("side", &repo.head().unwrap().peel_to_commit().unwrap(), false).unwrap();
        repo.set_head("refs/heads/side").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        let target = commit_file(&repo, &dir, "f.txt", "line1\nside change\n", "side edit");

        repo.set_head(&main_branch).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        commit_file(&repo, &dir, "f.txt", "line1\nmain change\n", "main edit");

        let folder = dir.to_str().unwrap();
        cherry_pick_git_commit_blocking(folder, &target.to_string()).unwrap();

        let err = continue_git_cherry_pick_blocking(folder).unwrap_err();
        assert_eq!(err.code, "unresolved_conflicts");

        abort_git_cherry_pick_blocking(folder).ok();
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn continue_git_cherry_pick_blocking_errors_when_nothing_is_in_progress() {
        let dir = test_repo_dir("continue-nothing-in-progress");
        let repo = git2::Repository::init(&dir).unwrap();
        commit_file(&repo, &dir, "f.txt", "line1\n", "base");

        let err = continue_git_cherry_pick_blocking(dir.to_str().unwrap()).unwrap_err();
        assert_eq!(err.code, "no_cherry_pick_in_progress");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cherry_pick_git_commit_blocking_rejects_starting_a_second_cherry_pick_while_one_is_in_progress() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("guards-in-progress");
        let repo = git2::Repository::init(&dir).unwrap();
        commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let main_branch = repo.head().unwrap().name().unwrap().to_string();

        repo.branch("side", &repo.head().unwrap().peel_to_commit().unwrap(), false).unwrap();
        repo.set_head("refs/heads/side").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        let target = commit_file(&repo, &dir, "f.txt", "line1\nside change\n", "side edit");

        repo.set_head(&main_branch).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        commit_file(&repo, &dir, "f.txt", "line1\nmain change\n", "main edit");

        let folder = dir.to_str().unwrap();
        cherry_pick_git_commit_blocking(folder, &target.to_string()).unwrap();

        let err = cherry_pick_git_commit_blocking(folder, &target.to_string()).unwrap_err();
        assert_eq!(err.code, "cherry_pick_in_progress");

        abort_git_cherry_pick_blocking(folder).ok();
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cherry_pick_git_commit_blocking_rejects_a_dirty_working_tree() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("guards-dirty");
        let repo = git2::Repository::init(&dir).unwrap();
        commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let main_branch = repo.head().unwrap().name().unwrap().to_string();

        repo.branch("side", &repo.head().unwrap().peel_to_commit().unwrap(), false).unwrap();
        repo.set_head("refs/heads/side").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        let target = commit_file(&repo, &dir, "g.txt", "g\n", "add g");

        repo.set_head(&main_branch).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        std::fs::write(dir.join("f.txt"), "line1\nuncommitted\n").unwrap();

        let folder = dir.to_str().unwrap();
        let err = cherry_pick_git_commit_blocking(folder, &target.to_string()).unwrap_err();
        assert_eq!(err.code, "dirty_working_tree");

        std::fs::remove_dir_all(&dir).ok();
    }

    // ------------------------------------------------------------------
    // Remote (SSH) — no live remote host is available in this environment,
    // matching the established convention in rebase.rs/conflict_resolution.rs:
    // confirms each function actually attempts the ssh round trip and
    // propagates the failure as an `Err` rather than panicking or silently
    // mapping it to a "safe" default.
    // ------------------------------------------------------------------

    const UNREACHABLE_HOST: &str = "nonexistent-host-for-test";

    #[test]
    fn remote_git_cherry_pick_state_inner_returns_err_for_unreachable_host() {
        assert!(remote_git_cherry_pick_state_inner(UNREACHABLE_HOST, "/tmp").is_err());
    }

    #[test]
    fn cherry_pick_remote_git_commit_inner_returns_err_for_unreachable_host() {
        let err = cherry_pick_remote_git_commit_inner(UNREACHABLE_HOST, "/tmp", "abc123").unwrap_err();
        // Must be the ssh failure propagating from the state pre-flight check,
        // not the `cherry_pick_in_progress`/`dirty_working_tree` guards
        // misreading an unknown state as "safe" and pressing on regardless.
        assert_ne!(err.code, "cherry_pick_in_progress");
        assert_ne!(err.code, "dirty_working_tree");
    }

    #[test]
    fn cherry_pick_remote_git_commit_inner_rejects_an_option_like_commit_id_before_any_ssh_call() {
        let err = cherry_pick_remote_git_commit_inner(UNREACHABLE_HOST, "/tmp", "--exec=touch x").unwrap_err();
        assert_eq!(err.code, "parse_error");
    }

    #[test]
    fn continue_remote_git_cherry_pick_inner_returns_err_for_unreachable_host() {
        let err = continue_remote_git_cherry_pick_inner(UNREACHABLE_HOST, "/tmp").unwrap_err();
        assert_ne!(err.code, "no_cherry_pick_in_progress");
    }

    #[test]
    fn abort_remote_git_cherry_pick_inner_returns_err_for_unreachable_host() {
        assert!(abort_remote_git_cherry_pick_inner(UNREACHABLE_HOST, "/tmp").is_err());
    }

    #[test]
    fn git_cherry_pick_state_reports_a_broken_repository() {
        let dir = crate::commands::git_test_support::broken_repo("cherry_pick-state-broken");
        assert!(git_cherry_pick_state_blocking(dir.to_str().unwrap()).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
