use crate::commands::git_backend::{discover_repo, if_exists, read_remote_git};
use crate::commands::git_commit_ops::git_error_message;
use crate::commands::ssh::{check_ssh_output, remote_path_arg, ssh_exec};
use crate::AppError;
use serde::Serialize;
use std::process::Command;

// git2 has no native SSH transport with a working credential-callback story
// here (see docs/architecture.md's remote-agent SSH login-shell precedent —
// Atelier deliberately doesn't build its own credential store), so push/pull
// would need to reimplement libgit2's SSH agent/key negotiation from scratch
// just for these three operations. Shelling out to the user's own `git`
// sidesteps that entirely and reuses whatever credential helper/SSH agent
// already works for them on the CLI — the same tradeoff the milestone's risk
// notes call out, scoped to sync operations only (status/diff/stage/commit/
// stash above stay on git2, matching the console-flash rationale up top).
pub(crate) fn git_command() -> Command {
    let mut cmd = Command::new("git");
    // Without this, a credential helper or SSH askpass prompt with nothing to
    // answer it (stdin is null via `.output()`) can block the subprocess —
    // and the calling button — forever instead of failing with a readable
    // error. `git` itself falls back to a clean "terminal prompts disabled" error.
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    // Set on every local git invocation, not just pull's: pins git's own
    // message text to English regardless of the user's locale so
    // `explain_pull_failure` (see pull_git_branch_blocking) — the only
    // caller that currently parses this text — can't be silently defeated
    // by a localized git.
    cmd.env("LC_ALL", "C");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

pub(crate) fn folder_git_command(folder: &str, args: &[&str]) -> Command {
    let mut cmd = git_command();
    cmd.arg("-C").arg(folder).args(args);
    cmd
}

pub(crate) fn run_local_git(folder: &str, op: &str, args: &[&str]) -> Result<(), AppError> {
    let output = folder_git_command(folder, args).output().map_err(AppError::io)?;
    if output.status.success() {
        return Ok(());
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(AppError::git(git_error_message(op, &stdout, &stderr, output.status)))
}

/// Shared `{ in_progress, conflicted }` shape read back from git's own
/// on-disk state for a paused, multi-step git operation — a rebase
/// (`rebase.rs`) or a cherry-pick (`cherry_pick.rs`). Both mean the same
/// thing regardless of which operation produced them, so both read/write
/// this one type rather than each declaring their own identical struct.
#[derive(Serialize, Default, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitPauseState {
    pub in_progress: bool,
    pub conflicted: bool,
}

// Untracked files are deliberately excluded: neither `git rebase` nor
// `git cherry-pick` ever touches them, so blocking on one would send the
// user to "commit or stash" for a file that isn't actually in the
// operation's way.
pub(crate) fn dirty_working_tree(repo: &git2::Repository) -> Result<bool, AppError> {
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(false);
    Ok(!repo.statuses(Some(&mut opts))?.is_empty())
}

pub(crate) fn index_has_conflicts(repo: &git2::Repository) -> Result<bool, git2::Error> {
    Ok(repo.index()?.has_conflicts())
}

// `--untracked-files=no` mirrors `dirty_working_tree`'s `include_untracked(false)`.
pub(crate) fn remote_working_tree_dirty(host: &str, folder: &str) -> Result<bool, AppError> {
    let cmd = format!("git -C {} status --porcelain --untracked-files=no", remote_path_arg(folder));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(!String::from_utf8_lossy(&output.stdout).trim().is_empty())
}

// `-u origin HEAD` rather than a bare `push`: a branch with no upstream yet
// (the common "I just made a branch" case, which the Sync section's own
// "No upstream configured" state explicitly surfaces) would otherwise always
// fail with "no upstream branch" — this both pushes and establishes tracking
// in one action, and is a no-op for a branch that already has an upstream.
fn push_git_branch_blocking(folder: &str) -> Result<(), AppError> {
    run_local_git(folder, "push", &["push", "-u", "origin", "HEAD"])
}

#[tauri::command]
pub async fn push_git_branch(folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || push_git_branch_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

// `--ff-only` refuses to start a merge/rebase at all when history has
// diverged or a local change would be overwritten — the pull either
// fast-forwards cleanly or fails without touching the working tree or index.
// A plain `git pull` would fall back to a merge and could leave the repo
// mid-conflict; that resolution flow is out of scope here (see #435) and
// silently landing conflict markers would violate "fail safely, don't
// auto-resolve". The three `-c` overrides pin that guarantee against the
// user's own git config: `merge.autoStash`/`rebase.autoStash` would otherwise
// stash-pop a dirty tree around the fast-forward (landing exactly the
// conflict markers this is meant to avoid), and `pull.rebase` would replace
// the merge with a rebase on older `git` where `--ff-only` alone doesn't
// reliably abort on divergence.
const PULL_FF_ONLY_ARGS: &[&str] =
    &["-c", "merge.autoStash=false", "-c", "rebase.autoStash=false", "-c", "pull.rebase=false", "pull", "--ff-only"];

// `--ff-only`'s failure shapes, rewritten into the actionable guidance #435's
// acceptance criteria call for — git's own raw messages either bury the
// actionable part in file-path detail or (for the diverged case) point at
// conflict-resolution flows ("git merge --no-ff", "git rebase") this phase
// intentionally doesn't offer in-app. Any other pull failure (network, auth,
// ...) keeps git's own message untouched.
//
// The tracked- and untracked-file overwrite cases need separate messages:
// Atelier's stash (`stash_save2` with default flags) excludes untracked
// files, so telling the user to "commit or stash" for the untracked case
// would send them through a stash that silently leaves the blocking file in
// place and the same pull failing again.
fn explain_pull_failure(mut err: AppError) -> AppError {
    // Not mutually exclusive: git reports every blocking condition it found
    // in one stderr blob, so a pull can be blocked by both a dirty tracked
    // file and a conflicting untracked file at once — checked independently
    // rather than as an if/else chain so neither case gets silently dropped.
    let overwrites_tracked = err.message.contains("Your local changes to the following files would be overwritten");
    let overwrites_untracked = err.message.contains("untracked working tree files would be overwritten");

    if overwrites_tracked && overwrites_untracked {
        err.message = "Pull aborted: this would overwrite both uncommitted local changes and untracked local files. Move or remove the untracked files, then commit or stash the rest, then pull again.".to_string();
    } else if overwrites_untracked {
        err.message = "Pull aborted: this would overwrite untracked local files. Move or remove them, then pull again.".to_string();
    } else if overwrites_tracked {
        err.message =
            "Pull aborted: this would overwrite uncommitted local changes. Commit or stash your changes, then pull again.".to_string();
    } else if err.message.contains("Not possible to fast-forward") {
        err.message =
            "Pull aborted: your branch and the remote have diverged. Use \"Merge & resolve conflicts\" to merge and resolve any conflicts in-app, or resolve manually from a terminal."
                .to_string();
        // A distinct code (rather than the generic git_error/ssh_error the
        // message-matching branches above keep) so the frontend can offer the
        // "Merge & resolve conflicts" action reliably, without re-matching
        // this same message text against a possibly-localized string.
        err.code = "git_diverged";
    }
    err
}

fn pull_git_branch_blocking(folder: &str) -> Result<(), AppError> {
    run_local_git(folder, "pull", PULL_FF_ONLY_ARGS).map_err(explain_pull_failure)
}

#[tauri::command]
pub async fn pull_git_branch(folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || pull_git_branch_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

fn fetch_git_remote_blocking(folder: &str) -> Result<(), AppError> {
    run_local_git(folder, "fetch", &["fetch"])
}

#[tauri::command]
pub async fn fetch_git_remote(folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || fetch_git_remote_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

fn build_remote_push_command(folder: &str) -> String {
    // `-u origin HEAD` rather than a bare push — see push_git_branch_blocking.
    format!("git -C {} push -u origin HEAD", remote_path_arg(folder))
}

fn build_remote_pull_command(folder: &str) -> String {
    // `--ff-only` plus the `-c` overrides — see pull_git_branch_blocking /
    // PULL_FF_ONLY_ARGS for why the config overrides are needed too.
    // `LC_ALL=C` pins git's message text to English on the remote host too —
    // see git_command's comment for why explain_pull_failure needs this.
    format!(
        "LC_ALL=C git -C {} -c merge.autoStash=false -c rebase.autoStash=false -c pull.rebase=false pull --ff-only",
        remote_path_arg(folder)
    )
}

fn build_remote_fetch_command(folder: &str) -> String {
    format!("git -C {} fetch", remote_path_arg(folder))
}

fn run_remote_git(host: &str, op: &str, cmd: &str) -> Result<(), AppError> {
    let output = ssh_exec(host, cmd).output().map_err(AppError::io)?;
    if output.status.success() {
        return Ok(());
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(AppError::ssh(git_error_message(op, &stdout, &stderr, output.status)))
}

fn push_remote_git_branch_inner(host: &str, folder: &str) -> Result<(), AppError> {
    run_remote_git(host, "push", &build_remote_push_command(folder))
}

#[tauri::command]
pub async fn push_remote_git_branch(host: String, folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || push_remote_git_branch_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn pull_remote_git_branch_inner(host: &str, folder: &str) -> Result<(), AppError> {
    run_remote_git(host, "pull", &build_remote_pull_command(folder)).map_err(explain_pull_failure)
}

#[tauri::command]
pub async fn pull_remote_git_branch(host: String, folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || pull_remote_git_branch_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn fetch_remote_git_remote_inner(host: &str, folder: &str) -> Result<(), AppError> {
    run_remote_git(host, "fetch", &build_remote_fetch_command(folder))
}

#[tauri::command]
pub async fn fetch_remote_git_remote(host: String, folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || fetch_remote_git_remote_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

// The opt-in counterpart to `pull_git_branch`'s ff-only safety: chosen by the
// user (via the "Merge & resolve conflicts" action surfaced for a
// `git_diverged` pull failure), a real merge that's allowed to land conflicts
// in the index/working tree for `commands::conflict_resolution`'s
// pick-a-side UI to resolve. `git merge` exits non-zero both for a real
// failure and for "landed conflicts, fix them" — checking whether *this*
// merge actually entered git's own in-progress-merge state (rather than just
// "the index has some conflicts", which could be stale leftovers from an
// unrelated stuck operation this merge never even started because of) tells
// them apart without depending on git's own message text at all.
fn merge_git_branch_blocking(folder: &str) -> Result<(), AppError> {
    let result = run_local_git(folder, "merge", &["merge", "--no-edit", "@{upstream}"]);
    if result.is_ok() {
        return Ok(());
    }
    if let Ok(repo) = git2::Repository::discover(folder) {
        if repo.state() == git2::RepositoryState::Merge {
            return Ok(());
        }
    }
    result
}

#[tauri::command]
pub async fn merge_git_branch(folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || merge_git_branch_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

// Leaves the merge abortable rather than force-resolving anything — the
// caller (e.g. GitSyncSection) offers this alongside the conflict-resolution
// panel for a conflict the pick-a-side model can't represent.
fn abort_git_merge_blocking(folder: &str) -> Result<(), AppError> {
    run_local_git(folder, "merge --abort", &["merge", "--abort"])
}

#[tauri::command]
pub async fn abort_git_merge(folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || abort_git_merge_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

// `MERGE_HEAD` exists only while a merge is actually in progress (git creates
// it right before stopping on conflicts, and removes it on `--abort`/commit)
// — the same "did *this* merge actually enter a conflict state" check
// `merge_git_branch_blocking` makes via `repo.state()`, mirrored here since
// there's no git2 index to inspect over SSH.
fn remote_merge_in_progress(host: &str, folder: &str) -> bool {
    let cmd = format!("git -C {} rev-parse -q --verify MERGE_HEAD", remote_path_arg(folder));
    match ssh_exec(host, &cmd).output() {
        Ok(out) => out.status.success(),
        Err(_) => false,
    }
}

fn merge_remote_git_branch_inner(host: &str, folder: &str) -> Result<(), AppError> {
    let cmd = format!("git -C {} merge --no-edit @{{upstream}}", remote_path_arg(folder));
    let result = run_remote_git(host, "merge", &cmd);
    if result.is_ok() || remote_merge_in_progress(host, folder) {
        return Ok(());
    }
    result
}

#[tauri::command]
pub async fn merge_remote_git_branch(host: String, folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || merge_remote_git_branch_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn abort_remote_git_merge_inner(host: &str, folder: &str) -> Result<(), AppError> {
    run_remote_git(host, "merge --abort", &format!("git -C {} merge --abort", remote_path_arg(folder)))
}

#[tauri::command]
pub async fn abort_remote_git_merge(host: String, folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || abort_remote_git_merge_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

#[derive(Serialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitSyncStatus {
    pub has_upstream: bool,
    pub ahead: usize,
    pub behind: usize,
}

fn git_sync_status_blocking(folder: &str) -> Result<GitSyncStatus, AppError> {
    let no_upstream = Ok(GitSyncStatus::default());
    let Some(repo) = discover_repo(folder)? else { return no_upstream };
    let Some(head) = if_exists(repo.head())?.filter(|head| head.is_branch()) else { return no_upstream };
    let local = head.peel_to_commit()?.id();
    let upstream = match git2::Branch::wrap(head).upstream() {
        // The branch tracks a URL rather than a named remote, so it has no tracking ref.
        Err(e) if e.code() == git2::ErrorCode::InvalidSpec => None,
        upstream => if_exists(upstream)?,
    };
    let Some(upstream) = upstream else { return no_upstream };
    let (ahead, behind) = repo.graph_ahead_behind(local, upstream.get().peel_to_commit()?.id())?;
    Ok(GitSyncStatus { has_upstream: true, ahead, behind })
}

#[tauri::command]
pub async fn read_git_sync_status(folder: String) -> Result<GitSyncStatus, AppError> {
    tauri::async_runtime::spawn_blocking(move || git_sync_status_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

// `rev-list --left-right --count <upstream>...HEAD` prints "<behind>\t<ahead>": the
// left side counts commits only on the upstream (what a pull would bring in),
// the right side counts commits only on HEAD (what a push would send). An
// empty output (detached HEAD, or no upstream, or one whose tracking ref is
// gone) reports no upstream rather than an error, like the local twin.
fn build_remote_sync_status_command(folder: &str) -> String {
    let f = remote_path_arg(folder);
    format!(
        "branch=$(git -C {f} symbolic-ref -q HEAD) || {{ s=$?; [ $s -eq 1 ] && exit 0; exit $s; }}; \
         upstream=$(git -C {f} for-each-ref --format='%(upstream)' \"$branch\") || exit; \
         [ -n \"$upstream\" ] && git -C {f} show-ref --verify -q \"$upstream\" || exit 0; \
         git -C {f} rev-list --left-right --count \"$upstream\"...HEAD"
    )
}

fn parse_remote_sync_status(output: &str) -> Result<GitSyncStatus, AppError> {
    let line = output.trim();
    if line.is_empty() {
        return Ok(GitSyncStatus::default());
    }
    let mut parts = line.split_whitespace();
    let (Some(behind), Some(ahead)) =
        (parts.next().and_then(|s| s.parse().ok()), parts.next().and_then(|s| s.parse().ok()))
    else {
        return Err(AppError::parse("Unexpected ahead/behind counts"));
    };
    Ok(GitSyncStatus { has_upstream: true, ahead, behind })
}

fn read_remote_git_sync_status_inner(host: &str, folder: &str) -> Result<GitSyncStatus, AppError> {
    parse_remote_sync_status(&read_remote_git(host, folder, &build_remote_sync_status_command(folder))?)
}

#[tauri::command]
pub async fn read_remote_git_sync_status(host: String, folder: String) -> Result<GitSyncStatus, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_sync_status_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_support::{diff_test_repo, disable_autocrlf, set_test_identity};
    use std::path::Path;

    // A bare "origin" repo plus a local clone-shaped repo (via diff_test_repo)
    // with `origin` added and upstream established through a real `git push
    // -u` — mirrors an actual clone closely enough to exercise push/pull/fetch
    // against, without shelling out to `git clone` for the fixture itself.
    // Returns (origin_dir, clone_dir, branch_name).
    fn sync_test_repo(tag: &str) -> (std::path::PathBuf, std::path::PathBuf, String) {
        let base = std::env::temp_dir().join(format!(
            "atelier-sync-test-{}-{}-{:?}",
            tag,
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&base).unwrap();
        let origin_dir = base.join("origin.git");
        git2::Repository::init_bare(&origin_dir).unwrap();

        let clone_dir = diff_test_repo(&format!("{tag}-clone"));
        set_test_identity(&clone_dir);
        let repo = git2::Repository::open(&clone_dir).unwrap();
        disable_autocrlf(&repo);
        let branch = repo.head().unwrap().shorthand().unwrap().to_string();
        repo.remote("origin", origin_dir.to_str().unwrap()).unwrap();

        let status = Command::new("git")
            .args(["-C", clone_dir.to_str().unwrap(), "push", "-u", "origin", &branch])
            .status()
            .unwrap();
        assert!(status.success(), "fixture setup push failed");

        (origin_dir, clone_dir, branch)
    }

    fn commit_file(dir: &std::path::Path, file: &str, content: &str, message: &str) {
        let repo = git2::Repository::open(dir).unwrap();
        std::fs::write(dir.join(file), content).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new(file)).unwrap();
        let tree_id = index.write_tree().unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let sig = git2::Signature::now("Test", "test@example.com").unwrap();
        let parent = repo.head().unwrap().peel_to_commit().unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &[&parent]).unwrap();
    }

    fn push_from(dir: &std::path::Path, branch: &str) {
        let status =
            Command::new("git").args(["-C", dir.to_str().unwrap(), "push", "origin", branch]).status().unwrap();
        assert!(status.success(), "fixture setup push failed");
    }

    fn clone_of(origin_dir: &std::path::Path, name: &str) -> std::path::PathBuf {
        let dir = origin_dir.parent().unwrap().join(name);
        let repo = git2::Repository::clone(origin_dir.to_str().unwrap(), &dir).unwrap();
        set_test_identity(&dir);
        disable_autocrlf(&repo);
        dir
    }

    #[test]
    fn push_git_branch_blocking_pushes_a_new_commit() {
        let (origin_dir, clone_dir, branch) = sync_test_repo("push-success");
        commit_file(&clone_dir, "tracked.txt", "pushed change\n", "second");

        push_git_branch_blocking(clone_dir.to_str().unwrap()).unwrap();

        let origin_repo = git2::Repository::open_bare(&origin_dir).unwrap();
        let origin_head =
            origin_repo.find_reference(&format!("refs/heads/{branch}")).unwrap().peel_to_commit().unwrap();
        let clone_repo = git2::Repository::open(&clone_dir).unwrap();
        let local_head = clone_repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(origin_head.id(), local_head.id());

        std::fs::remove_dir_all(&clone_dir).ok();
        std::fs::remove_dir_all(&origin_dir).ok();
    }

    #[test]
    fn push_git_branch_blocking_errors_without_a_remote() {
        let dir = diff_test_repo("push-no-remote");
        set_test_identity(&dir);

        let result = push_git_branch_blocking(dir.to_str().unwrap());

        assert!(result.is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn fetch_git_remote_blocking_updates_remote_tracking_ref_without_moving_head() {
        let (origin_dir, clone_dir, branch) = sync_test_repo("fetch-success");
        let clone2_dir = clone_of(&origin_dir, "clone2-fetch");
        commit_file(&clone2_dir, "tracked.txt", "from clone2\n", "from clone2");
        push_from(&clone2_dir, &branch);

        let head_before = git2::Repository::open(&clone_dir).unwrap().head().unwrap().target();

        fetch_git_remote_blocking(clone_dir.to_str().unwrap()).unwrap();

        let repo = git2::Repository::open(&clone_dir).unwrap();
        assert_eq!(repo.head().unwrap().target(), head_before, "fetch must not move HEAD");
        let remote_tracking =
            repo.find_reference(&format!("refs/remotes/origin/{branch}")).unwrap().peel_to_commit().unwrap();
        let origin_repo = git2::Repository::open_bare(&origin_dir).unwrap();
        let origin_head =
            origin_repo.find_reference(&format!("refs/heads/{branch}")).unwrap().peel_to_commit().unwrap();
        assert_eq!(remote_tracking.id(), origin_head.id());

        std::fs::remove_dir_all(&clone_dir).ok();
        std::fs::remove_dir_all(&clone2_dir).ok();
        std::fs::remove_dir_all(&origin_dir).ok();
    }

    #[test]
    fn pull_git_branch_blocking_fast_forwards_a_clean_working_tree() {
        let (origin_dir, clone_dir, branch) = sync_test_repo("pull-ff");
        let clone2_dir = clone_of(&origin_dir, "clone2-pull-ff");
        commit_file(&clone2_dir, "tracked.txt", "ff content\n", "ff commit");
        push_from(&clone2_dir, &branch);

        pull_git_branch_blocking(clone_dir.to_str().unwrap()).unwrap();

        let content = std::fs::read_to_string(clone_dir.join("tracked.txt")).unwrap();
        assert_eq!(content, "ff content\n");

        std::fs::remove_dir_all(&clone_dir).ok();
        std::fs::remove_dir_all(&clone2_dir).ok();
        std::fs::remove_dir_all(&origin_dir).ok();
    }

    #[test]
    fn pull_git_branch_blocking_fails_without_touching_uncommitted_changes() {
        let (origin_dir, clone_dir, branch) = sync_test_repo("pull-conflict");
        let clone2_dir = clone_of(&origin_dir, "clone2-pull-conflict");
        commit_file(&clone2_dir, "tracked.txt", "remote change\n", "remote commit");
        push_from(&clone2_dir, &branch);

        // Uncommitted local change to the same file, not yet fetched — a
        // fast-forward would have to overwrite it.
        std::fs::write(clone_dir.join("tracked.txt"), "local uncommitted change\n").unwrap();

        let result = pull_git_branch_blocking(clone_dir.to_str().unwrap());
        let err = result.expect_err("pull must fail rather than overwrite or merge");
        assert!(err.message.to_lowercase().contains("commit or stash"), "{}", err.message);

        let content = std::fs::read_to_string(clone_dir.join("tracked.txt")).unwrap();
        assert_eq!(content, "local uncommitted change\n", "the dirty file must be left untouched");
        let repo = git2::Repository::open(&clone_dir).unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::Clean, "must not enter a mid-merge state");

        std::fs::remove_dir_all(&clone_dir).ok();
        std::fs::remove_dir_all(&clone2_dir).ok();
        std::fs::remove_dir_all(&origin_dir).ok();
    }

    #[test]
    fn pull_git_branch_blocking_fails_safely_even_with_merge_autostash_enabled() {
        // A user's own `merge.autoStash`/`rebase.autoStash` would otherwise
        // stash-pop the dirty file around the fast-forward and land it back
        // with conflict markers — exactly the "auto-resolve" the acceptance
        // criteria forbid. PULL_FF_ONLY_ARGS's `-c` overrides must win over
        // this repo-level config.
        let (origin_dir, clone_dir, branch) = sync_test_repo("pull-autostash");
        let clone2_dir = clone_of(&origin_dir, "clone2-pull-autostash");
        commit_file(&clone2_dir, "tracked.txt", "remote change\n", "remote commit");
        push_from(&clone2_dir, &branch);

        {
            let repo = git2::Repository::open(&clone_dir).unwrap();
            let mut config = repo.config().unwrap();
            config.set_bool("merge.autoStash", true).unwrap();
            config.set_bool("rebase.autoStash", true).unwrap();
        }
        std::fs::write(clone_dir.join("tracked.txt"), "local uncommitted change\n").unwrap();

        let result = pull_git_branch_blocking(clone_dir.to_str().unwrap());
        let err = result.expect_err("pull must fail rather than autostash/merge");
        assert!(err.message.to_lowercase().contains("commit or stash"), "{}", err.message);

        let content = std::fs::read_to_string(clone_dir.join("tracked.txt")).unwrap();
        assert_eq!(content, "local uncommitted change\n", "the dirty file must be left untouched");
        let repo = git2::Repository::open(&clone_dir).unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::Clean, "must not enter a mid-merge state");

        std::fs::remove_dir_all(&clone_dir).ok();
        std::fs::remove_dir_all(&clone2_dir).ok();
        std::fs::remove_dir_all(&origin_dir).ok();
    }

    #[test]
    fn pull_git_branch_blocking_fails_on_diverged_clean_history() {
        // Distinct from the uncommitted-changes case above: the working tree
        // is clean, but both sides gained commits — `--ff-only` must refuse
        // this too, since there's no single ref update that would apply.
        let (origin_dir, clone_dir, branch) = sync_test_repo("pull-diverged");
        let clone2_dir = clone_of(&origin_dir, "clone2-pull-diverged");
        commit_file(&clone2_dir, "tracked.txt", "remote diverged change\n", "remote commit");
        push_from(&clone2_dir, &branch);

        commit_file(&clone_dir, "local_only.txt", "local commit\n", "local commit");
        let local_head_before = git2::Repository::open(&clone_dir).unwrap().head().unwrap().target();

        let result = pull_git_branch_blocking(clone_dir.to_str().unwrap());
        let err = result.expect_err("pull must fail rather than merge diverged history");
        assert!(err.message.to_lowercase().contains("diverged"), "{}", err.message);
        assert!(err.message.to_lowercase().contains("conflict"), "{}", err.message);

        let repo = git2::Repository::open(&clone_dir).unwrap();
        assert_eq!(repo.head().unwrap().target(), local_head_before, "HEAD must not move");
        assert_eq!(repo.state(), git2::RepositoryState::Clean, "must not enter a mid-merge state");

        std::fs::remove_dir_all(&clone_dir).ok();
        std::fs::remove_dir_all(&clone2_dir).ok();
        std::fs::remove_dir_all(&origin_dir).ok();
    }

    #[test]
    fn explain_pull_failure_rewrites_the_overwrite_case() {
        let err = explain_pull_failure(AppError::git(
            "error: Your local changes to the following files would be overwritten by merge:\n\ttracked.txt\nPlease commit your changes or stash them before you merge.\nAborting",
        ));
        assert!(err.message.to_lowercase().contains("commit or stash"), "{}", err.message);
    }

    #[test]
    fn explain_pull_failure_rewrites_the_diverged_case() {
        let err = explain_pull_failure(AppError::git("fatal: Not possible to fast-forward, aborting."));
        assert!(err.message.to_lowercase().contains("diverged"), "{}", err.message);
        assert!(err.message.to_lowercase().contains("conflict"), "{}", err.message);
    }

    #[test]
    fn explain_pull_failure_gives_the_diverged_case_a_distinct_code() {
        let err = explain_pull_failure(AppError::git("fatal: Not possible to fast-forward, aborting."));
        assert_eq!(err.code, "git_diverged");
    }

    #[test]
    fn explain_pull_failure_leaves_the_code_untouched_for_other_cases() {
        let err = explain_pull_failure(AppError::git(
            "error: Your local changes to the following files would be overwritten by merge:\n\ttracked.txt\nPlease commit your changes or stash them before you merge.\nAborting",
        ));
        assert_eq!(err.code, "git_error");
    }

    #[test]
    fn merge_git_branch_blocking_lands_real_conflicts_instead_of_erroring() {
        let (origin_dir, clone_dir, branch) = sync_test_repo("merge-diverged");
        let clone2_dir = clone_of(&origin_dir, "clone2-merge-diverged");
        commit_file(&clone2_dir, "tracked.txt", "remote diverged change\n", "remote commit");
        push_from(&clone2_dir, &branch);

        commit_file(&clone_dir, "tracked.txt", "local diverged change\n", "local commit");
        fetch_git_remote_blocking(clone_dir.to_str().unwrap()).unwrap();

        let result = merge_git_branch_blocking(clone_dir.to_str().unwrap());
        assert!(result.is_ok(), "a real conflict must be reported as Ok, not an error: {result:?}");

        let repo = git2::Repository::open(&clone_dir).unwrap();
        let index = repo.index().unwrap();
        assert!(index.conflicts().unwrap().count() > 0, "the merge should have landed a real conflict");

        std::fs::remove_dir_all(&clone_dir).ok();
        std::fs::remove_dir_all(&clone2_dir).ok();
        std::fs::remove_dir_all(&origin_dir).ok();
    }

    #[test]
    fn merge_git_branch_blocking_propagates_a_real_failure_that_never_entered_a_merge_state() {
        // No upstream configured at all — `@{upstream}` fails to resolve, so
        // `git merge` errors out before ever starting a merge (repo.state()
        // stays Clean). This must propagate as a real error, not be mistaken
        // for "landed a conflict, go resolve it" the way a genuine conflict
        // would be.
        let dir = diff_test_repo("merge-no-upstream");

        let result = merge_git_branch_blocking(dir.to_str().unwrap());
        assert!(result.is_err(), "a real merge failure must propagate as an error");

        let repo = git2::Repository::open(&dir).unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::Clean);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn abort_git_merge_blocking_clears_a_conflicted_merge() {
        let (origin_dir, clone_dir, branch) = sync_test_repo("merge-abort");
        let clone2_dir = clone_of(&origin_dir, "clone2-merge-abort");
        commit_file(&clone2_dir, "tracked.txt", "remote diverged change\n", "remote commit");
        push_from(&clone2_dir, &branch);

        commit_file(&clone_dir, "tracked.txt", "local diverged change\n", "local commit");
        fetch_git_remote_blocking(clone_dir.to_str().unwrap()).unwrap();
        merge_git_branch_blocking(clone_dir.to_str().unwrap()).unwrap();

        let result = abort_git_merge_blocking(clone_dir.to_str().unwrap());
        assert!(result.is_ok(), "{result:?}");

        let repo = git2::Repository::open(&clone_dir).unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::Clean);

        std::fs::remove_dir_all(&clone_dir).ok();
        std::fs::remove_dir_all(&clone2_dir).ok();
        std::fs::remove_dir_all(&origin_dir).ok();
    }

    #[test]
    fn explain_pull_failure_leaves_unrelated_errors_untouched() {
        let err = explain_pull_failure(AppError::git("fatal: unable to access 'https://example.invalid/': Could not resolve host"));
        assert!(err.message.contains("Could not resolve host"), "{}", err.message);
    }

    #[test]
    fn explain_pull_failure_rewrites_the_untracked_overwrite_case_distinctly_from_tracked() {
        // Atelier's stash excludes untracked files, so this case must not get
        // the tracked-overwrite "commit or stash" advice — that would send
        // the user through a stash that doesn't touch the blocking file.
        let err = explain_pull_failure(AppError::git(
            "error: The following untracked working tree files would be overwritten by merge:\n\tnewfile.txt\nPlease move or remove them before you merge.\nAborting",
        ));
        assert!(err.message.to_lowercase().contains("move or remove"), "{}", err.message);
        assert!(!err.message.to_lowercase().contains("stash"), "{}", err.message);
    }

    #[test]
    fn explain_pull_failure_covers_both_tracked_and_untracked_overwrites_at_once() {
        // git reports every blocking condition in one stderr blob (tracked
        // paragraph first, then untracked, per unpack_trees's own order) — a
        // pull can be blocked by both at once, and neither should be dropped.
        let err = explain_pull_failure(AppError::git(
            "error: Your local changes to the following files would be overwritten by merge:\n\ttracked.txt\nPlease commit your changes or stash them before you merge.\nerror: The following untracked working tree files would be overwritten by merge:\n\tnewfile.txt\nPlease move or remove them before you merge.\nAborting",
        ));
        assert!(err.message.to_lowercase().contains("move or remove"), "{}", err.message);
        assert!(err.message.to_lowercase().contains("commit or stash"), "{}", err.message);
    }

    #[test]
    fn explain_pull_failure_rewrites_ssh_wrapped_errors_the_same_way() {
        // pull_remote_git_branch_inner wraps failures with AppError::ssh
        // rather than AppError::git — the rewrite must apply regardless of
        // which code produced the error.
        let err = explain_pull_failure(AppError::ssh("fatal: Not possible to fast-forward, aborting."));
        assert_eq!(err.code, "git_diverged");
        assert!(err.message.to_lowercase().contains("diverged"), "{}", err.message);
    }

    #[test]
    fn pull_ff_only_args_disable_autostash_and_pull_rebase() {
        assert!(PULL_FF_ONLY_ARGS.contains(&"pull"));
        assert!(PULL_FF_ONLY_ARGS.contains(&"--ff-only"));
        assert!(PULL_FF_ONLY_ARGS.windows(2).any(|w| w == ["-c", "merge.autoStash=false"]));
        assert!(PULL_FF_ONLY_ARGS.windows(2).any(|w| w == ["-c", "rebase.autoStash=false"]));
        assert!(PULL_FF_ONLY_ARGS.windows(2).any(|w| w == ["-c", "pull.rebase=false"]));
    }

    #[test]
    fn build_remote_push_command_sets_upstream_on_head() {
        let cmd = build_remote_push_command("/repo");
        assert!(cmd.contains("push -u origin HEAD"), "{cmd}");
        assert!(cmd.contains("/repo"), "{cmd}");
    }

    #[test]
    fn build_remote_pull_command_is_fast_forward_only() {
        // Asserted directly on the function push/pull_remote_git_branch_inner
        // actually call, so a dropped `--ff-only` (the safety guarantee for a
        // remote pull) fails a test instead of only failing in production.
        let cmd = build_remote_pull_command("/repo");
        assert!(cmd.contains("pull --ff-only"), "{cmd}");
        assert!(cmd.contains("-c merge.autoStash=false"), "{cmd}");
        assert!(cmd.contains("-c rebase.autoStash=false"), "{cmd}");
        assert!(cmd.contains("-c pull.rebase=false"), "{cmd}");
        assert!(cmd.starts_with("LC_ALL=C git "), "{cmd}");
    }

    #[test]
    fn build_remote_fetch_command_is_a_plain_fetch() {
        let cmd = build_remote_fetch_command("/repo");
        assert!(cmd.contains("git -C"), "{cmd}");
        assert!(cmd.trim_end().ends_with("fetch"), "{cmd}");
    }

    #[test]
    fn push_remote_git_branch_inner_returns_err_for_unreachable_host() {
        let result = push_remote_git_branch_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn pull_remote_git_branch_inner_returns_err_for_unreachable_host() {
        let result = pull_remote_git_branch_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn fetch_remote_git_remote_inner_returns_err_for_unreachable_host() {
        let result = fetch_remote_git_remote_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn read_remote_git_sync_status_inner_returns_err_for_unreachable_host() {
        let result = read_remote_git_sync_status_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn parse_remote_sync_status_parses_behind_and_ahead_counts() {
        let status = parse_remote_sync_status("2\t3\n").unwrap();
        assert_eq!(status, GitSyncStatus { has_upstream: true, ahead: 3, behind: 2 });
    }

    #[test]
    fn parse_remote_sync_status_on_empty_output_yields_no_upstream() {
        assert_eq!(parse_remote_sync_status("").unwrap(), GitSyncStatus::default());
        assert_eq!(parse_remote_sync_status("   \n").unwrap(), GitSyncStatus::default());
    }

    #[test]
    fn parse_remote_sync_status_on_malformed_output_is_an_error() {
        assert!(parse_remote_sync_status("not-a-number").is_err());
    }

    #[test]
    fn build_remote_sync_status_command_references_the_upstream_and_folder() {
        let cmd = build_remote_sync_status_command("/repo");
        assert!(cmd.contains("%(upstream)"), "{cmd}");
        assert!(cmd.contains("rev-list --left-right --count"), "{cmd}");
        assert!(cmd.contains("/repo"), "{cmd}");
    }

    #[test]
    fn git_sync_status_blocking_reports_no_upstream_when_none_configured() {
        let dir = diff_test_repo("sync-no-upstream");
        let status = git_sync_status_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(status, GitSyncStatus::default());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn git_sync_status_blocking_on_a_non_repo_yields_no_upstream() {
        let dir = std::env::temp_dir().join(format!("atelier-sync-status-non-repo-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let status = git_sync_status_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(status, GitSyncStatus::default());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn git_sync_status_blocking_on_an_unborn_branch_yields_no_upstream() {
        let dir = std::env::temp_dir().join(format!("atelier-sync-status-unborn-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        git2::Repository::init(&dir).unwrap();
        let status = git_sync_status_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(status, GitSyncStatus::default());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn git_sync_status_blocking_reports_ahead_and_behind_against_the_upstream() {
        let (origin_dir, clone_dir, branch) = sync_test_repo("sync-ahead-behind");
        // Deliberately asymmetric (2 ahead, 1 behind) rather than an equal
        // count on each side — an equal ahead/behind would still pass if the
        // two were transposed.
        commit_file(&clone_dir, "tracked.txt", "ahead commit one\n", "ahead one");
        commit_file(&clone_dir, "tracked.txt", "ahead commit two\n", "ahead two");

        let clone2_dir = clone_of(&origin_dir, "clone2-sync");
        commit_file(&clone2_dir, "other.txt", "behind commit\n", "behind");
        push_from(&clone2_dir, &branch);

        // The remote-tracking ref only sees the new origin commit once
        // fetched — a plain fetch (no merge) is enough to populate it.
        fetch_git_remote_blocking(clone_dir.to_str().unwrap()).unwrap();

        let status = git_sync_status_blocking(clone_dir.to_str().unwrap()).unwrap();
        assert_eq!(status, GitSyncStatus { has_upstream: true, ahead: 2, behind: 1 });

        std::fs::remove_dir_all(&clone_dir).ok();
        std::fs::remove_dir_all(&clone2_dir).ok();
        std::fs::remove_dir_all(&origin_dir).ok();
    }

    #[test]
    fn git_sync_status_reports_a_broken_repository_and_lost_history() {
        use crate::commands::git_test_support::{broken_repo, commit_log_test_repo, remove_object};
        let broken = broken_repo("sync-broken");
        assert!(git_sync_status_blocking(broken.to_str().unwrap()).is_err());
        let (lost, hashes) = commit_log_test_repo("sync-lost", 1);
        remove_object(&lost, &hashes[0]);
        assert!(git_sync_status_blocking(lost.to_str().unwrap()).is_err());
        std::fs::remove_dir_all(&broken).ok();
        std::fs::remove_dir_all(&lost).ok();
    }

    // Each state of a branch, read by both twins.
    #[cfg(unix)]
    #[test]
    fn sync_status_agrees_between_local_and_remote() {
        use crate::commands::git_test_support::{commit_log_test_repo, read_as_remote, run_git, unique_test_dir};
        let (origin, hashes) = commit_log_test_repo("sync-twins-origin", 2);
        let clone = unique_test_dir("sync-twins-clone");
        run_git(&clone, &["clone", "-q", origin.to_str().unwrap(), "."]);
        let folder = clone.to_str().unwrap();
        let check = |case: &str, expected: GitSyncStatus| {
            assert_eq!(git_sync_status_blocking(folder).unwrap(), expected, "local, {case}");
            let text = read_as_remote(&clone, &build_remote_sync_status_command(folder)).unwrap();
            assert_eq!(parse_remote_sync_status(&text).unwrap(), expected, "remote, {case}");
        };

        run_git(&clone, &["reset", "-q", "--hard", &hashes[2]]);
        check("behind", GitSyncStatus { has_upstream: true, ahead: 0, behind: 2 });
        run_git(&clone, &["checkout", "-q", "--detach"]);
        check("detached", GitSyncStatus::default());
        run_git(&clone, &["checkout", "-q", "-"]);
        run_git(&clone, &["remote", "remove", "origin"]);
        check("no remote", GitSyncStatus::default());
        run_git(&clone, &["remote", "add", "origin", origin.to_str().unwrap()]);
        run_git(&clone, &["fetch", "-q"]);
        let branch = git2::Repository::open(&clone).unwrap().head().unwrap().shorthand().unwrap().to_string();
        run_git(&clone, &["branch", "-q", "-u", &format!("origin/{branch}")]);
        run_git(&clone, &["update-ref", "-d", &format!("refs/remotes/origin/{branch}")]);
        check("upstream gone", GitSyncStatus::default());
        run_git(&clone, &["config", &format!("branch.{branch}.remote"), "git@example.com:fork/repo.git"]);
        check("upstream on a URL", GitSyncStatus::default());
        run_git(&clone, &["checkout", "-q", "--orphan", "fresh"]);
        check("no commits", GitSyncStatus::default());

        std::fs::remove_dir_all(&origin).ok();
        std::fs::remove_dir_all(&clone).ok();
    }
}
