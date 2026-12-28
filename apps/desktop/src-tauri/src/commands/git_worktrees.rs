use crate::commands::git_backend::{run_backend, GitBackend, LocalGit, RemoteGit};
use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::AppError;
use std::path::Path;

// Creates a worktree at `path` checked out onto `branch` — an existing local
// branch, or (mirroring checkout_git_branch_blocking's DWIM) a newly created
// one off HEAD when no branch by that name exists yet.
pub(crate) fn create_git_worktree_blocking(folder: &str, path: &str, branch: &str) -> Result<(), AppError> {
    let repo = git2::Repository::discover(folder)?;
    // The frontend resolves paths against the repo root before calling
    // (`resolveWorktreePath`), so `path` normally arrives absolute. A
    // relative one still resolves against the repo's own workdir rather
    // than this process's CWD, which `git2`/`Path` would otherwise use.
    let base = repo.workdir().map(Path::to_path_buf).unwrap_or_else(|| Path::new(folder).to_path_buf());
    let wt_path = if Path::new(path).is_relative() { base.join(path) } else { Path::new(path).to_path_buf() };
    let name = wt_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| AppError::git("invalid worktree path"))?;

    let reference = match repo.find_branch(branch, git2::BranchType::Local) {
        Ok(existing) => existing.into_reference(),
        Err(_) => {
            let commit = repo.head()?.peel_to_commit()?;
            repo.branch(branch, &commit, false)?.into_reference()
        }
    };

    let mut opts = git2::WorktreeAddOptions::new();
    opts.reference(Some(&reference));
    repo.worktree(name, &wt_path, Some(&opts))?;
    Ok(())
}

#[tauri::command]
pub async fn create_git_worktree(folder: String, path: String, branch: String) -> Result<(), AppError> {
    run_backend(LocalGit, move |b| b.create_worktree(&folder, &path, &branch)).await
}

// `--end-of-options` guards every positional that follows it: right after
// the subcommand in the existing-branch case (guarding both `path` and the
// `branch` commit-ish), and right after `-b`'s own required argument in the
// new-branch case (guarding `path`, the only positional left by then) —
// placing it after `path` instead would leave `path` itself open to being
// parsed as an option if it began with `-`.
fn build_remote_worktree_add_command(folder: &str, path: &str, branch: &str) -> String {
    let f = remote_path_arg(folder);
    let path_q = remote_path_arg(path);
    let branch_q = shell_quote(branch);
    let ref_q = shell_quote(&format!("refs/heads/{branch}"));
    let script = format!(
        "if git -C {f} show-ref --verify --quiet {ref_q}; then \
             git -C {f} worktree add --end-of-options {path_q} {branch_q}; \
         else \
             git -C {f} worktree add -b {branch_q} --end-of-options {path_q}; \
         fi"
    );
    format!("bash -c {}", shell_quote(&script))
}

pub(crate) fn create_remote_git_worktree_inner(host: &str, folder: &str, path: &str, branch: &str) -> Result<(), AppError> {
    let output = ssh_exec(host, &build_remote_worktree_add_command(folder, path, branch))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(())
}

#[tauri::command]
pub async fn create_remote_git_worktree(
    host: String,
    folder: String,
    path: String,
    branch: String,
) -> Result<(), AppError> {
    run_backend(RemoteGit { host }, move |b| b.create_worktree(&folder, &path, &branch)).await
}

// True when `path`'s own working tree has any pending change. Checked before
// every removal below so a worktree carrying uncommitted work is refused
// rather than silently discarded — git2's `Worktree::prune` itself has no
// such guard (its `valid` flag only governs pruning a still-present
// worktree, not the state of its contents).
// `Repository::open` (not `discover`, which walks *up* toward ancestor
// repos) so a stale or already-gone worktree directory reports "not dirty"
// — nothing left to lose, so removal can proceed and clean up the
// registration — rather than either erroring outright or (worse)
// discovering an unrelated ancestor repo and reporting *its* dirtiness.
// Matches the remote script, where a missing directory's `git status` is
// silently empty too.
fn is_worktree_dirty(path: &str) -> Result<bool, git2::Error> {
    // Only a genuinely *missing* directory is treated as "nothing to lose" —
    // an existing-but-unreadable one (corrupt gitdir, transient lock, a
    // permission error) must still fail loudly via `Repository::open`'s `?`
    // below rather than being folded into the same "safe to proceed" case,
    // which would otherwise route a real, populated worktree into the
    // recursive `working_tree(true)` delete this check exists to prevent.
    if !Path::new(path).exists() {
        return Ok(false);
    }
    let repo = git2::Repository::open(path)?;
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(true);
    let statuses = repo.statuses(Some(&mut opts))?;
    Ok(!statuses.is_empty())
}

fn find_worktree_by_path(repo: &git2::Repository, worktree_path: &str) -> Result<git2::Worktree, AppError> {
    let canon_target = std::fs::canonicalize(worktree_path).ok();
    let names = repo.worktrees()?;
    for name in names.iter().flatten() {
        let wt = repo.find_worktree(name)?;
        let matches = match (&canon_target, std::fs::canonicalize(wt.path())) {
            (Some(a), Ok(b)) => *a == b,
            _ => wt.path() == Path::new(worktree_path),
        };
        if matches {
            return Ok(wt);
        }
    }
    Err(AppError::git(format!("worktree not found: {worktree_path}")))
}

pub(crate) fn remove_git_worktree_blocking(folder: &str, worktree_path: &str) -> Result<(), AppError> {
    if is_worktree_dirty(worktree_path)? {
        return Err(AppError::git("worktree has uncommitted changes"));
    }
    let repo = git2::Repository::discover(folder)?;
    let worktree = find_worktree_by_path(&repo, worktree_path)?;
    let mut prune_opts = git2::WorktreePruneOptions::new();
    // `valid` defaults to false, under which git2 refuses to prune a worktree
    // that still validates (a resolvable HEAD, no lock) — i.e. exactly the
    // ordinary, clean worktree this command exists to remove. `working_tree`
    // additionally deletes the checkout directory itself, not just the
    // internal `.git/worktrees/<name>` registration.
    prune_opts.valid(true).working_tree(true);
    worktree.prune(Some(&mut prune_opts))?;
    Ok(())
}

#[tauri::command]
pub async fn remove_git_worktree(folder: String, worktree_path: String) -> Result<(), AppError> {
    run_backend(LocalGit, move |b| b.remove_worktree(&folder, &worktree_path)).await
}

// Detects dirty state itself (rather than relying on plain `git worktree
// remove`'s own refusal) so the error message matches the local git2 path's.
// Only a missing directory skips the check outright (mirrors
// `is_worktree_dirty` — nothing left to lose, so `worktree remove` can still
// clean up the stale registration); an existing directory where `git status`
// itself fails (corrupt gitdir, permission error) blocks with an explicit
// error instead of being silently treated as clean.
fn build_remote_worktree_remove_command(folder: &str, worktree_path: &str) -> String {
    let f = remote_path_arg(folder);
    let wt = remote_path_arg(worktree_path);
    let script = format!(
        "if [ -d {wt} ]; then \
             if ! dirty=$(git -C {wt} status --porcelain 2>/dev/null); then \
                 echo 'could not determine worktree status' 1>&2; exit 1; \
             fi; \
             if [ -n \"$dirty\" ]; then echo 'worktree has uncommitted changes' 1>&2; exit 1; fi; \
         fi; \
         git -C {f} worktree remove --end-of-options {wt}"
    );
    format!("bash -c {}", shell_quote(&script))
}

pub(crate) fn remove_remote_git_worktree_inner(host: &str, folder: &str, worktree_path: &str) -> Result<(), AppError> {
    let output = ssh_exec(host, &build_remote_worktree_remove_command(folder, worktree_path))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(())
}

#[tauri::command]
pub async fn remove_remote_git_worktree(host: String, folder: String, worktree_path: String) -> Result<(), AppError> {
    run_backend(RemoteGit { host }, move |b| b.remove_worktree(&folder, &worktree_path)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_support::{diff_test_repo};

    // Short and counter-based (not a nanosecond timestamp): the resulting name
    // becomes a path segment nested inside `.git/worktrees/<name>` on top of
    // an already-long temp-dir repo path, and Windows' ~260-char MAX_PATH
    // doesn't leave much room for two verbose, uniqueness-padded names.
    fn worktree_test_path(tag: &str) -> std::path::PathBuf {
        static COUNTER: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        std::env::temp_dir().join(format!("atelier-wt-{}-{}-{}", tag, std::process::id(), n))
    }

    #[test]
    fn create_worktree_with_new_branch_succeeds() {
        let dir = diff_test_repo("wt-new-branch");
        let wt_path = worktree_test_path("create-new-branch");

        create_git_worktree_blocking(dir.to_str().unwrap(), wt_path.to_str().unwrap(), "feature-x").unwrap();

        assert!(wt_path.join("tracked.txt").exists());
        let repo = git2::Repository::open(&dir).unwrap();
        let branch_repo = git2::Repository::open(&wt_path).unwrap();
        assert_eq!(branch_repo.head().unwrap().shorthand(), Some("feature-x"));
        assert_eq!(repo.worktrees().unwrap().iter().flatten().count(), 1);

        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&wt_path).ok();
    }

    #[test]
    fn create_worktree_with_existing_branch_checks_it_out() {
        let dir = diff_test_repo("wt-existing-branch");
        let wt_path = worktree_test_path("create-existing-branch");
        {
            let repo = git2::Repository::open(&dir).unwrap();
            let head = repo.head().unwrap().peel_to_commit().unwrap();
            repo.branch("already-here", &head, false).unwrap();
        }

        create_git_worktree_blocking(dir.to_str().unwrap(), wt_path.to_str().unwrap(), "already-here").unwrap();

        let branch_repo = git2::Repository::open(&wt_path).unwrap();
        assert_eq!(branch_repo.head().unwrap().shorthand(), Some("already-here"));

        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&wt_path).ok();
    }

    #[test]
    fn remove_clean_worktree_succeeds() {
        let dir = diff_test_repo("wt-remove-clean");
        let wt_path = worktree_test_path("remove-clean");
        create_git_worktree_blocking(dir.to_str().unwrap(), wt_path.to_str().unwrap(), "to-remove").unwrap();

        remove_git_worktree_blocking(dir.to_str().unwrap(), wt_path.to_str().unwrap()).unwrap();

        let repo = git2::Repository::open(&dir).unwrap();
        assert_eq!(repo.worktrees().unwrap().iter().flatten().count(), 0);
        assert!(!wt_path.exists());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remove_worktree_keeps_what_its_links_point_to() {
        let dir = diff_test_repo("wt-remove-link");
        let wt_path = worktree_test_path("remove-link");
        let outside = worktree_test_path("remove-link-target");
        create_git_worktree_blocking(dir.to_str().unwrap(), wt_path.to_str().unwrap(), "to-remove-link").unwrap();
        std::fs::write(dir.join(".git/info/exclude"), "node_modules\n").unwrap();
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(outside.join("keep.txt"), "x").unwrap();
        crate::commands::git_test_support::link_folder(&outside, &wt_path.join("node_modules"));

        remove_git_worktree_blocking(dir.to_str().unwrap(), wt_path.to_str().unwrap()).unwrap();

        assert!(!wt_path.exists() && outside.join("keep.txt").exists());

        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&outside).ok();
    }

    #[test]
    fn remove_dirty_worktree_is_blocked() {
        let dir = diff_test_repo("wt-remove-dirty");
        let wt_path = worktree_test_path("remove-dirty");
        create_git_worktree_blocking(dir.to_str().unwrap(), wt_path.to_str().unwrap(), "to-remove-dirty").unwrap();
        std::fs::write(wt_path.join("tracked.txt"), "uncommitted change\n").unwrap();

        let err = remove_git_worktree_blocking(dir.to_str().unwrap(), wt_path.to_str().unwrap()).unwrap_err();
        assert!(err.message.contains("uncommitted"), "{}", err.message);

        let repo = git2::Repository::open(&dir).unwrap();
        assert_eq!(repo.worktrees().unwrap().iter().flatten().count(), 1);
        assert!(wt_path.exists());

        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&wt_path).ok();
    }

    #[test]
    fn remove_worktree_whose_directory_is_already_gone_still_prunes_the_registration() {
        let dir = diff_test_repo("wt-remove-stale");
        let wt_path = worktree_test_path("remove-stale");
        create_git_worktree_blocking(dir.to_str().unwrap(), wt_path.to_str().unwrap(), "to-remove-stale").unwrap();
        std::fs::remove_dir_all(&wt_path).unwrap();

        remove_git_worktree_blocking(dir.to_str().unwrap(), wt_path.to_str().unwrap()).unwrap();

        let repo = git2::Repository::open(&dir).unwrap();
        assert_eq!(repo.worktrees().unwrap().iter().flatten().count(), 0);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn create_worktree_resolves_a_relative_path_against_the_repo_workdir_not_the_process_cwd() {
        let dir = diff_test_repo("wt-relative-path");
        let sibling_name = worktree_test_path("relative-sibling")
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let relative = format!("../{sibling_name}");
        let expected_path = dir.parent().unwrap().join(&sibling_name);

        create_git_worktree_blocking(dir.to_str().unwrap(), &relative, "relative-branch").unwrap();

        assert!(expected_path.join("tracked.txt").exists(), "worktree should land next to the repo, not the process cwd");
        let repo = git2::Repository::open(&dir).unwrap();
        assert_eq!(repo.worktrees().unwrap().iter().flatten().count(), 1);

        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&expected_path).ok();
    }

    #[test]
    fn build_remote_worktree_add_command_reuses_existing_local_branch() {
        // Assert on the interpolated path/branch text and the `--end-of-options`
        // placement rather than exact quoting, which the outer `bash -c`
        // shell_quote (build_remote_checkout_command's tests hit the same thing)
        // escapes a second time.
        let cmd = build_remote_worktree_add_command("/repo", "/repo-wt", "feature");
        assert!(cmd.contains("show-ref"), "{cmd}");
        assert!(cmd.contains("worktree add --end-of-options"), "{cmd}");
        assert!(cmd.contains("worktree add -b"), "{cmd}");
        assert!(cmd.contains("/repo-wt"), "{cmd}");
        assert!(cmd.contains("feature"), "{cmd}");
    }

    #[test]
    fn build_remote_worktree_add_command_expands_a_home_relative_path() {
        let cmd = build_remote_worktree_add_command("/repo", "~/wt", "feature");
        assert!(cmd.contains("$HOME"), "{cmd}");
        assert!(cmd.contains("wt"), "{cmd}");
    }

    #[test]
    fn build_remote_worktree_remove_command_checks_dirty_before_removing() {
        let cmd = build_remote_worktree_remove_command("/repo", "/repo-wt");
        assert!(cmd.contains("[ -d"), "{cmd}");
        assert!(cmd.contains("status --porcelain"), "{cmd}");
        assert!(cmd.contains("uncommitted changes"), "{cmd}");
        assert!(cmd.contains("could not determine worktree status"), "{cmd}");
        assert!(cmd.contains("worktree remove --end-of-options"), "{cmd}");
        assert!(cmd.contains("/repo-wt"), "{cmd}");
    }
}
