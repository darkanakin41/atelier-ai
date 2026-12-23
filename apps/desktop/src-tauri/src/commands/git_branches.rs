use crate::commands::git_backend::{read_remote_git, run_backend, GitBackend, LocalGit, RemoteGit};
use crate::commands::git_status::is_repo_not_found;
use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::AppError;
use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchInfo {
    pub name: String,
    pub is_remote: bool,
    pub is_current: bool,
}

// Drops each remote's symbolic `HEAD` alias (e.g. `origin/HEAD`) — it isn't a
// checkout target, just a pointer at whichever branch the remote's own HEAD
// names — and sorts by name. Shared by the git2 and SSH-`for-each-ref` listing
// paths so the "what counts as a real branch" rule lives in one place.
fn finalize_branches(mut branches: Vec<GitBranchInfo>) -> Vec<GitBranchInfo> {
    branches.retain(|b| !(b.is_remote && b.name.ends_with("/HEAD")));
    branches.sort_by(|a, b| a.name.cmp(&b.name));
    branches
}

// Lists local and remote-tracking branches via git2.
fn git_branches(folder: &str) -> Result<Vec<GitBranchInfo>, git2::Error> {
    let repo = git2::Repository::discover(folder)?;
    let mut branches = Vec::new();
    for entry in repo.branches(None)? {
        let (branch, branch_type) = entry?;
        let Some(name) = branch.name()?.map(str::to_string) else { continue };
        branches.push(GitBranchInfo {
            name,
            is_remote: branch_type == git2::BranchType::Remote,
            is_current: branch.is_head(),
        });
    }
    Ok(finalize_branches(branches))
}

pub(crate) fn list_git_branches_blocking(folder: &str) -> Result<Vec<GitBranchInfo>, AppError> {
    match git_branches(folder) {
        Ok(branches) => Ok(branches),
        Err(e) if is_repo_not_found(&e) => Ok(Vec::new()),
        Err(e) => Err(e.into()),
    }
}

#[tauri::command]
pub async fn list_git_branches(folder: String) -> Result<Vec<GitBranchInfo>, AppError> {
    run_backend(LocalGit, move |b| b.list_branches(&folder)).await
}

// Parses `git for-each-ref`'s NUL-delimited `<is-remote>\t<name>` records — not
// plain `git branch -a`, whose indentation/`*`-marker output isn't safely
// parseable. `build_remote_branches_command` terminates every record with
// `%00`, so a branch name containing a literal tab or newline can't be
// mistaken for a record boundary.
fn parse_for_each_ref(text: &str) -> Vec<GitBranchInfo> {
    let mut branches = Vec::new();
    for record in text.split('\0') {
        let record = record.trim_matches('\n');
        if record.is_empty() {
            continue;
        }
        let Some((kind, name)) = record.split_once('\t') else { continue };
        branches.push(GitBranchInfo {
            name: name.to_string(),
            is_remote: kind == "remote",
            is_current: false,
        });
    }
    branches
}

fn build_remote_branches_command(folder: &str) -> String {
    let f = remote_path_arg(folder);
    // The leading `\n` before CURRENT= is a fixed anchor for parse_remote_git_branches
    // to split on, so an empty (branch-less) repo still parses correctly. Each
    // for-each-ref record is `%00`-terminated (not just `%09`-separated), so
    // parse_for_each_ref's NUL split sees one record per branch rather than
    // the newline-joined blob for-each-ref would otherwise print.
    format!(
        "git -C {f} for-each-ref --format='local%09%(refname:short)%00' refs/heads/ && \
         git -C {f} for-each-ref --format='remote%09%(refname:short)%00' refs/remotes/ && \
         printf '\\nCURRENT=%s\\n' \"$(git -C {f} branch --show-current 2>/dev/null)\""
    )
}

// Parses `build_remote_branches_command`'s output end to end: the NUL-delimited
// for-each-ref records plus the trailing `CURRENT=<name>` marker used to flag
// the current local branch (for-each-ref itself has no notion of "current").
fn parse_remote_git_branches(text: &str) -> Vec<GitBranchInfo> {
    let (refs_text, current_line) = text.rsplit_once("\nCURRENT=").unwrap_or((text, ""));
    let current = current_line.trim();
    let mut branches = finalize_branches(parse_for_each_ref(refs_text));
    if !current.is_empty() {
        for branch in branches.iter_mut() {
            if !branch.is_remote && branch.name == current {
                branch.is_current = true;
            }
        }
    }
    branches
}

pub(crate) fn list_remote_git_branches_inner(host: &str, folder: &str) -> Result<Vec<GitBranchInfo>, AppError> {
    Ok(parse_remote_git_branches(&read_remote_git(host, folder, &build_remote_branches_command(folder))?))
}

#[tauri::command]
pub async fn list_remote_git_branches(host: String, folder: String) -> Result<Vec<GitBranchInfo>, AppError> {
    run_backend(RemoteGit { host }, move |b| b.list_branches(&folder)).await
}

// Checks out `refname` (a full ref, e.g. `refs/heads/feature`), leaving HEAD
// pointing at it. Uses git2's default (safe) checkout strategy, which refuses
// to overwrite a dirty working-tree file that conflicts with the target —
// that refusal surfaces here as an `Err` rather than silently discarding or
// force-overwriting local changes.
fn checkout_ref(repo: &git2::Repository, refname: &str) -> Result<(), git2::Error> {
    let object = repo.revparse_single(refname)?;
    repo.checkout_tree(&object, None)?;
    repo.set_head(refname)?;
    Ok(())
}

// The local branch name a remote-tracking ref like "origin/feature" DWIMs to —
// everything after its first "/". Shared by the git2 and SSH checkout paths.
fn short_branch_name(branch: &str) -> &str {
    branch.split_once('/').map(|(_, rest)| rest).unwrap_or(branch)
}

// Switches to `branch`: an existing local branch by that name, or — matching
// plain `git checkout <remote-branch>` — a remote-tracking branch, for which a
// local tracking branch is checked out. If a local branch with the DWIM'd
// short name already exists (e.g. checking out "origin/feature" again after
// switching away from "feature"), that existing local branch is checked out
// directly rather than erroring on "branch already exists".
pub(crate) fn checkout_git_branch_blocking(folder: &str, branch: &str) -> Result<(), AppError> {
    let repo = git2::Repository::discover(folder)?;

    if let Ok(local) = repo.find_branch(branch, git2::BranchType::Local) {
        let refname = local.get().name().ok_or_else(|| AppError::git("branch has no name"))?;
        checkout_ref(&repo, refname)?;
        return Ok(());
    }

    let remote = repo
        .find_branch(branch, git2::BranchType::Remote)
        .map_err(|_| AppError::git(format!("branch not found: {branch}")))?;
    let commit = remote.get().peel_to_commit()?;
    let short_name = short_branch_name(branch);

    if let Ok(existing_local) = repo.find_branch(short_name, git2::BranchType::Local) {
        let refname = existing_local.get().name().ok_or_else(|| AppError::git("branch has no name"))?;
        checkout_ref(&repo, refname)?;
        return Ok(());
    }

    // Check out the remote commit's tree onto the current HEAD *before* creating
    // the local branch, so a conflicting dirty file aborts the whole operation
    // rather than leaving behind an orphan branch that would then block every
    // retry with "branch already exists" (the check above).
    repo.checkout_tree(commit.as_object(), None)?;
    let mut local_branch = repo.branch(short_name, &commit, false)?;
    local_branch.set_upstream(Some(branch))?;
    let refname = local_branch.get().name().ok_or_else(|| AppError::git("branch has no name"))?.to_string();
    repo.set_head(&refname)?;
    Ok(())
}

#[tauri::command]
pub async fn checkout_git_branch(folder: String, branch: String) -> Result<(), AppError> {
    run_backend(LocalGit, move |b| b.checkout_branch(&folder, &branch)).await
}

// Mirrors checkout_git_branch_blocking's local/remote-tracking distinction over
// SSH: an existing local branch — either `branch` itself, or (matching the
// git2 path's collision handling) an existing local branch with `branch`'s
// DWIM'd short name — is checked out as-is; only when neither exists does a
// remote-tracking branch (which, unlike an unqualified name, plain
// `git checkout` would detach HEAD at rather than track) get checked out via
// an explicit `-b <short> --track`. `--end-of-options` guards the final
// positional `branch`/`short` arguments against being parsed as flags by a
// branch name starting with `-`.
fn build_remote_checkout_command(folder: &str, branch: &str) -> String {
    let f = remote_path_arg(folder);
    let branch_q = shell_quote(branch);
    let local_ref_q = shell_quote(&format!("refs/heads/{branch}"));
    let remote_ref_q = shell_quote(&format!("refs/remotes/{branch}"));
    let short_name = short_branch_name(branch);
    let short_local_ref_q = shell_quote(&format!("refs/heads/{}", short_name));
    let short_q = shell_quote(short_name);
    let script = format!(
        "if git -C {f} show-ref --verify --quiet {local_ref_q}; then \
             git -C {f} checkout --end-of-options {branch_q}; \
         elif git -C {f} show-ref --verify --quiet {short_local_ref_q}; then \
             git -C {f} checkout --end-of-options {short_q}; \
         elif git -C {f} show-ref --verify --quiet {remote_ref_q}; then \
             git -C {f} checkout -b {short_q} --track --end-of-options {branch_q}; \
         else \
             echo 'branch not found' 1>&2; exit 1; \
         fi"
    );
    format!("bash -c {}", shell_quote(&script))
}

pub(crate) fn checkout_remote_git_branch_inner(host: &str, folder: &str, branch: &str) -> Result<(), AppError> {
    let output = ssh_exec(host, &build_remote_checkout_command(folder, branch))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(())
}

#[tauri::command]
pub async fn checkout_remote_git_branch(host: String, folder: String, branch: String) -> Result<(), AppError> {
    run_backend(RemoteGit { host }, move |b| b.checkout_branch(&folder, &branch)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_support::{diff_test_repo, disable_autocrlf};
    use std::path::Path;

    /// A repo with two branches — the initial one (whatever name git2 picks for
    /// the unborn branch) and "feature", each pointing at a commit with
    /// differing content for `tracked.txt`. HEAD is left on the initial branch.
    /// Returns (dir, initial_branch_name).
    fn two_branch_test_repo(tag: &str) -> (std::path::PathBuf, String) {
        let dir = diff_test_repo(tag);
        let repo = git2::Repository::open(&dir).unwrap();
        disable_autocrlf(&repo);
        let initial_branch = repo.head().unwrap().shorthand().unwrap().to_string();
        let base_commit = repo.head().unwrap().peel_to_commit().unwrap();
        repo.branch("feature", &base_commit, false).unwrap();

        repo.set_head("refs/heads/feature").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        std::fs::write(dir.join("tracked.txt"), "feature content\n").unwrap();
        {
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("tracked.txt")).unwrap();
            let tree_id = index.write_tree().unwrap();
            index.write().unwrap();
            let tree = repo.find_tree(tree_id).unwrap();
            let sig = git2::Signature::now("Test", "test@example.com").unwrap();
            let parent = repo.head().unwrap().peel_to_commit().unwrap();
            repo.commit(Some("HEAD"), &sig, &sig, "feature commit", &tree, &[&parent]).unwrap();
        }

        repo.set_head(&format!("refs/heads/{initial_branch}")).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        (dir, initial_branch)
    }

    #[test]
    fn git_branches_lists_local_branches_and_flags_current() {
        let (dir, initial_branch) = two_branch_test_repo("branches-local");
        let branches = list_git_branches_blocking(dir.to_str().unwrap()).unwrap();

        let current = branches.iter().find(|b| b.name == initial_branch).unwrap();
        assert!(current.is_current);
        assert!(!current.is_remote);

        let feature = branches.iter().find(|b| b.name == "feature").unwrap();
        assert!(!feature.is_current);
        assert!(!feature.is_remote);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn git_branches_includes_remote_tracking_branches_and_skips_symbolic_head() {
        let (dir, _initial_branch) = two_branch_test_repo("branches-remote");
        let repo = git2::Repository::open(&dir).unwrap();
        let feature_commit = repo.find_branch("feature", git2::BranchType::Local).unwrap().get().peel_to_commit().unwrap();
        repo.reference("refs/remotes/origin/feature", feature_commit.id(), true, "test").unwrap();
        repo.reference_symbolic("refs/remotes/origin/HEAD", "refs/remotes/origin/feature", true, "test").unwrap();

        let branches = list_git_branches_blocking(dir.to_str().unwrap()).unwrap();
        let remote_feature = branches.iter().find(|b| b.name == "origin/feature").unwrap();
        assert!(remote_feature.is_remote);
        assert!(!branches.iter().any(|b| b.name == "origin/HEAD"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn git_branches_on_non_repo_yields_empty() {
        let dir = std::env::temp_dir().join(format!(
            "atelier-branches-non-repo-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(list_git_branches_blocking(dir.to_str().unwrap()).unwrap().is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn checkout_git_branch_switches_to_an_existing_local_branch() {
        let (dir, _initial_branch) = two_branch_test_repo("checkout-local");
        checkout_git_branch_blocking(dir.to_str().unwrap(), "feature").unwrap();

        let repo = git2::Repository::open(&dir).unwrap();
        assert_eq!(repo.head().unwrap().shorthand(), Some("feature"));
        let content = std::fs::read_to_string(dir.join("tracked.txt")).unwrap();
        assert_eq!(content, "feature content\n");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn checkout_git_branch_creates_local_tracking_branch_from_remote() {
        // Only a remote-tracking branch exists here (no local "feature" yet) —
        // matches the scenario the acceptance criteria calls out: checking out
        // a remote-tracking branch with no local counterpart must DWIM a local
        // tracking branch, like plain `git checkout <remote-branch>`.
        let dir = diff_test_repo("checkout-remote-tracking");
        let commit_id = {
            let repo = git2::Repository::open(&dir).unwrap();
            disable_autocrlf(&repo);
            std::fs::write(dir.join("tracked.txt"), "remote feature content\n").unwrap();
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("tracked.txt")).unwrap();
            let tree_id = index.write_tree().unwrap();
            index.write().unwrap();
            let tree = repo.find_tree(tree_id).unwrap();
            let sig = git2::Signature::now("Test", "test@example.com").unwrap();
            let parent = repo.head().unwrap().peel_to_commit().unwrap();
            // update_ref: None — this commit isn't reachable from any branch yet,
            // only from the refs/remotes/origin/feature ref set up below.
            let commit_id = repo.commit(None, &sig, &sig, "remote feature commit", &tree, &[&parent]).unwrap();
            repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
            // set_upstream (exercised by checkout_git_branch_blocking below) needs an
            // actual configured remote to resolve "origin" against — a bare ref under
            // refs/remotes/ with no matching remote.origin.url isn't enough.
            repo.remote("origin", "https://example.invalid/repo.git").unwrap();
            repo.reference("refs/remotes/origin/feature", commit_id, true, "test").unwrap();
            assert!(repo.find_branch("feature", git2::BranchType::Local).is_err());
            commit_id
        };

        checkout_git_branch_blocking(dir.to_str().unwrap(), "origin/feature").unwrap();

        let repo = git2::Repository::open(&dir).unwrap();
        assert_eq!(repo.head().unwrap().shorthand(), Some("feature"));
        let local_feature = repo.find_branch("feature", git2::BranchType::Local).unwrap();
        assert_eq!(local_feature.get().target(), Some(commit_id));
        let content = std::fs::read_to_string(dir.join("tracked.txt")).unwrap();
        assert_eq!(content, "remote feature content\n");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn checkout_git_branch_fails_on_conflicting_dirty_working_tree() {
        let (dir, _initial_branch) = two_branch_test_repo("checkout-conflict");
        // Uncommitted change to the same file the target branch also changes,
        // with different content on each side — a genuine checkout conflict.
        std::fs::write(dir.join("tracked.txt"), "uncommitted local change\n").unwrap();

        let result = checkout_git_branch_blocking(dir.to_str().unwrap(), "feature");
        assert!(result.is_err(), "checkout must fail rather than discard the dirty change");

        let content = std::fs::read_to_string(dir.join("tracked.txt")).unwrap();
        assert_eq!(content, "uncommitted local change\n", "the dirty file must be left untouched");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn checkout_git_branch_errors_for_unknown_branch() {
        let (dir, _initial_branch) = two_branch_test_repo("checkout-unknown");
        let result = checkout_git_branch_blocking(dir.to_str().unwrap(), "does-not-exist");
        assert!(result.is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn checkout_git_branch_reuses_existing_local_branch_when_remote_tracking_dwim_would_collide() {
        // "feature" already exists locally (from two_branch_test_repo) *and* a
        // remote-tracking "origin/feature" points at the same commit — checking
        // out "origin/feature" must reuse the existing local branch rather than
        // erroring on git2's "branch already exists".
        let (dir, _initial_branch) = two_branch_test_repo("checkout-existing-local-reuse");
        {
            let repo = git2::Repository::open(&dir).unwrap();
            let feature_commit_id =
                repo.find_branch("feature", git2::BranchType::Local).unwrap().get().peel_to_commit().unwrap().id();
            repo.reference("refs/remotes/origin/feature", feature_commit_id, true, "test").unwrap();
        }

        checkout_git_branch_blocking(dir.to_str().unwrap(), "origin/feature").unwrap();

        let repo = git2::Repository::open(&dir).unwrap();
        assert_eq!(repo.head().unwrap().shorthand(), Some("feature"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn checkout_git_branch_remote_tracking_dwim_leaves_no_orphan_branch_on_conflict() {
        // A dirty file conflicting with the remote-tracking branch's content
        // must fail the checkout *before* the local tracking branch is created —
        // otherwise the branch would persist and permanently block every retry
        // with "branch already exists", even after the conflict is resolved.
        let dir = diff_test_repo("checkout-remote-orphan");
        let commit_id = {
            let repo = git2::Repository::open(&dir).unwrap();
            disable_autocrlf(&repo);
            std::fs::write(dir.join("tracked.txt"), "remote feature content\n").unwrap();
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("tracked.txt")).unwrap();
            let tree_id = index.write_tree().unwrap();
            index.write().unwrap();
            let tree = repo.find_tree(tree_id).unwrap();
            let sig = git2::Signature::now("Test", "test@example.com").unwrap();
            let parent = repo.head().unwrap().peel_to_commit().unwrap();
            let commit_id = repo.commit(None, &sig, &sig, "remote feature commit", &tree, &[&parent]).unwrap();
            repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
            repo.remote("origin", "https://example.invalid/repo.git").unwrap();
            repo.reference("refs/remotes/origin/feature", commit_id, true, "test").unwrap();
            commit_id
        };
        std::fs::write(dir.join("tracked.txt"), "uncommitted conflicting change\n").unwrap();

        let first_attempt = checkout_git_branch_blocking(dir.to_str().unwrap(), "origin/feature");
        assert!(first_attempt.is_err(), "conflicting checkout must fail");

        let repo = git2::Repository::open(&dir).unwrap();
        assert!(
            repo.find_branch("feature", git2::BranchType::Local).is_err(),
            "a failed remote-tracking checkout must not leave an orphan local branch behind"
        );
        drop(repo);

        // Resolve the conflict and retry — must succeed now that no orphan
        // branch is blocking it.
        std::fs::write(dir.join("tracked.txt"), "remote feature content\n").unwrap();
        checkout_git_branch_blocking(dir.to_str().unwrap(), "origin/feature").unwrap();
        let repo = git2::Repository::open(&dir).unwrap();
        let local_feature = repo.find_branch("feature", git2::BranchType::Local).unwrap();
        assert_eq!(local_feature.get().target(), Some(commit_id));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn build_remote_checkout_command_checks_out_a_local_branch_directly() {
        // The script always contains both the "existing local branch" and
        // "create a tracking branch" code paths as static shell text — which
        // one actually runs is decided remotely by `show-ref`. Assert on the
        // interpolated ref/branch values rather than exact quoting, which the
        // outer `bash -c` shell_quote escapes a second time.
        let cmd = build_remote_checkout_command("/repo", "feature");
        assert!(cmd.contains("refs/heads/feature"));
        assert!(cmd.contains("checkout --end-of-options"));
        assert!(cmd.contains("--track"));
    }

    #[test]
    fn build_remote_checkout_command_creates_a_tracking_branch_for_a_remote_ref() {
        let cmd = build_remote_checkout_command("/repo", "origin/feature");
        assert!(cmd.contains("refs/remotes/origin/feature"));
        assert!(cmd.contains("checkout -b"));
        assert!(cmd.contains("--track"));
        assert!(cmd.contains("--end-of-options"));
        assert!(cmd.contains("origin/feature"));
    }

    #[test]
    fn build_remote_checkout_command_reuses_an_existing_local_branch_with_the_dwimd_short_name() {
        // Checking out "origin/feature" again after a local "feature" already
        // exists (the same collision checkout_git_branch_blocking handles on
        // the git2 side) must check out the existing local branch rather than
        // fall through to `checkout -b feature`, which would fail with
        // "branch already exists".
        let cmd = build_remote_checkout_command("/repo", "origin/feature");
        assert!(cmd.contains("refs/heads/feature"));
    }

    #[test]
    fn finalize_branches_drops_remote_head_alias_but_keeps_a_local_branch_literally_named_head() {
        let branches = finalize_branches(vec![
            GitBranchInfo { name: "origin/HEAD".to_string(), is_remote: true, is_current: false },
            GitBranchInfo { name: "wip/HEAD".to_string(), is_remote: false, is_current: false },
            GitBranchInfo { name: "main".to_string(), is_remote: false, is_current: true },
        ]);
        assert!(!branches.iter().any(|b| b.name == "origin/HEAD"));
        assert!(branches.iter().any(|b| b.name == "wip/HEAD"));
        assert_eq!(branches[0].name, "main");
    }

    #[test]
    fn parse_for_each_ref_splits_local_and_remote_records() {
        let text = "local\tmain\0remote\torigin/main\0remote\torigin/HEAD\0";
        let branches = parse_for_each_ref(text);
        assert_eq!(branches.len(), 3);
        assert!(branches.iter().any(|b| b.name == "main" && !b.is_remote));
        assert!(branches.iter().any(|b| b.name == "origin/main" && b.is_remote));
        assert!(branches.iter().any(|b| b.name == "origin/HEAD" && b.is_remote));
    }

    #[test]
    fn parse_remote_git_branches_end_to_end_from_realistic_command_output() {
        // Shaped exactly like build_remote_branches_command's real output: NUL
        // terminated for-each-ref records followed by the CURRENT= marker —
        // this is what regressed when the command emitted newline-terminated
        // records but the parser split on NUL.
        let text = "local\tmain\0local\tfeature\0remote\torigin/main\0remote\torigin/HEAD\0\nCURRENT=feature\n";
        let branches = parse_remote_git_branches(text);
        assert_eq!(branches.len(), 3, "origin/HEAD must be dropped: {branches:?}");
        let feature = branches.iter().find(|b| b.name == "feature").unwrap();
        assert!(feature.is_current);
        let main = branches.iter().find(|b| b.name == "main" && !b.is_remote).unwrap();
        assert!(!main.is_current);
        assert!(branches.iter().any(|b| b.name == "origin/main" && b.is_remote));
    }

    #[test]
    fn parse_remote_git_branches_handles_a_branch_less_repo() {
        let text = "\nCURRENT=\n";
        assert!(parse_remote_git_branches(text).is_empty());
    }

    #[test]
    fn remote_git_branches_inner_returns_err_for_unreachable_host() {
        let result = list_remote_git_branches_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn checkout_remote_git_branch_inner_returns_err_for_unreachable_host() {
        let result = checkout_remote_git_branch_inner("nonexistent-host-for-test", "/tmp", "main");
        assert!(result.is_err());
    }

    #[cfg(unix)]
    #[test]
    fn remote_branch_listing_fails_when_the_first_of_its_reads_does() {
        use crate::commands::git_test_support::{diff_test_repo, read_as_remote};
        let dir = diff_test_repo("remote-branches");
        let command = build_remote_branches_command(dir.to_str().unwrap());
        assert_eq!(parse_remote_git_branches(&read_as_remote(&dir, &command).unwrap()).len(), 1);
        assert!(read_as_remote(&dir, &command.replacen("refname:short", "nonsense", 1)).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
