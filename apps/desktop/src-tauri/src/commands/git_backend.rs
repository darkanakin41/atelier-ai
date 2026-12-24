use crate::commands::git_branches::GitBranchInfo;
use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec_shared, SERVER_ALIVE_OPTS};
use crate::AppError;
use std::process::Output;

// `None` for what is legitimately absent (no repository, no commits yet, no
// upstream), so a caller can show that as empty without hiding a real failure.
// Wrap only the lookup itself: libgit2 also reports a missing object, a broken
// repository, as `NotFound`.
pub(crate) fn if_exists<T>(result: Result<T, git2::Error>) -> Result<Option<T>, git2::Error> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(e) if matches!(e.code(), git2::ErrorCode::NotFound | git2::ErrorCode::UnbornBranch) => Ok(None),
        Err(e) => Err(e),
    }
}

pub(crate) fn discover_repo(folder: &str) -> Result<Option<git2::Repository>, git2::Error> {
    if_exists(git2::Repository::discover(folder))
}

// Checks for the repository first, as some git commands (`git diff`) report a
// missing one as a usage error. `LC_ALL=C` keeps the messages
// `remote_git_text` matches in English.
pub(crate) fn build_remote_git_read(folder: &str, command: &str) -> String {
    let script =
        format!("export LC_ALL=C; git -C {} rev-parse --git-dir >/dev/null || exit; {command}", remote_path_arg(folder));
    format!("sh -c {}", shell_quote(&script))
}

pub(crate) fn remote_git_output(host: &str, folder: &str, command: &str) -> Result<Output, AppError> {
    ssh_exec_shared(host, &build_remote_git_read(folder, command), &SERVER_ALIVE_OPTS).output().map_err(AppError::io)
}

// The remote twin of `if_exists`: no repository, or one without commits, reads
// as empty text; every other failure is an error.
pub(crate) fn remote_git_text(output: &Output) -> Result<String, AppError> {
    let stderr = String::from_utf8_lossy(&output.stderr);
    let absent = output.status.code() == Some(128)
        && (stderr.contains("not a git repository")
            || stderr.contains("does not have any commits yet")
            || (stderr.contains("cannot change to") && stderr.contains("No such file or directory")));
    if absent {
        return Ok(String::new());
    }
    check_ssh_output(output).map_err(AppError::ssh)?;
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

pub(crate) fn read_remote_git(host: &str, folder: &str, command: &str) -> Result<String, AppError> {
    remote_git_text(&remote_git_output(host, folder, command)?)
}

// Unifies the local (git2) and SSH-remote implementation of each git
// operation behind one interface, so a `#[tauri::command]` wrapper doesn't
// need to hand-write its own `spawn_blocking` boilerplate for both sides —
// it just picks a backend and calls through `run_backend`. Each method's
// two impls (`LocalGit`/`RemoteGit`) still call into the existing
// `*_blocking`/`*_inner` functions in `git_branches.rs`/`git_worktrees.rs`;
// this trait only removes the duplication in the command wrappers around
// them, not the git2-vs-ssh logic itself, which genuinely differs per side.
pub trait GitBackend: Send + 'static {
    fn list_branches(&self, folder: &str) -> Result<Vec<GitBranchInfo>, AppError>;
    fn checkout_branch(&self, folder: &str, branch: &str) -> Result<(), AppError>;
    fn create_worktree(&self, folder: &str, path: &str, branch: &str) -> Result<(), AppError>;
    fn remove_worktree(&self, folder: &str, worktree_path: &str) -> Result<(), AppError>;
}

pub struct LocalGit;

pub struct RemoteGit {
    pub host: String,
}

impl GitBackend for LocalGit {
    fn list_branches(&self, folder: &str) -> Result<Vec<GitBranchInfo>, AppError> {
        crate::commands::git_branches::list_git_branches_blocking(folder)
    }

    fn checkout_branch(&self, folder: &str, branch: &str) -> Result<(), AppError> {
        crate::commands::git_branches::checkout_git_branch_blocking(folder, branch)
    }

    fn create_worktree(&self, folder: &str, path: &str, branch: &str) -> Result<(), AppError> {
        crate::commands::git_worktrees::create_git_worktree_blocking(folder, path, branch)
    }

    fn remove_worktree(&self, folder: &str, worktree_path: &str) -> Result<(), AppError> {
        crate::commands::git_worktrees::remove_git_worktree_blocking(folder, worktree_path)
    }
}

impl GitBackend for RemoteGit {
    fn list_branches(&self, folder: &str) -> Result<Vec<GitBranchInfo>, AppError> {
        crate::commands::git_branches::list_remote_git_branches_inner(&self.host, folder)
    }

    fn checkout_branch(&self, folder: &str, branch: &str) -> Result<(), AppError> {
        crate::commands::git_branches::checkout_remote_git_branch_inner(&self.host, folder, branch)
    }

    fn create_worktree(&self, folder: &str, path: &str, branch: &str) -> Result<(), AppError> {
        crate::commands::git_worktrees::create_remote_git_worktree_inner(&self.host, folder, path, branch)
    }

    fn remove_worktree(&self, folder: &str, worktree_path: &str) -> Result<(), AppError> {
        crate::commands::git_worktrees::remove_remote_git_worktree_inner(&self.host, folder, worktree_path)
    }
}

// Shared `spawn_blocking` + `AppError::io` mapping every git command wrapper
// otherwise repeats by hand — the actual per-command work is `f`, which
// picks which `GitBackend` method to call.
pub async fn run_backend<B, T, F>(backend: B, f: F) -> Result<T, AppError>
where
    B: Send + 'static,
    T: Send + 'static,
    F: FnOnce(B) -> Result<T, AppError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || f(backend)).await.map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_support::diff_test_repo;

    #[tokio::test]
    async fn run_backend_returns_the_closures_ok_value() {
        let result = run_backend(LocalGit, |b| b.list_branches("/nonexistent-path-for-test")).await;
        assert!(result.is_ok());
    }

    #[test]
    fn local_git_list_branches_matches_the_blocking_function() {
        let dir = diff_test_repo("backend-local-list-branches");
        let via_trait = LocalGit.list_branches(dir.to_str().unwrap()).unwrap();
        let via_direct = crate::commands::git_branches::list_git_branches_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(via_trait, via_direct);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_git_list_branches_errors_for_unreachable_host() {
        let remote = RemoteGit { host: "nonexistent-host-for-test".to_string() };
        assert!(remote.list_branches("/tmp").is_err());
    }

    #[cfg(unix)]
    mod remote_reads {
        use super::super::*;
        use crate::commands::git_test_support::{broken_repo, diff_test_repo, read_as_remote, unique_test_dir};
        use std::os::unix::process::ExitStatusExt;

        fn ssh_result(code: i32, stderr: &str) -> Output {
            Output { status: std::process::ExitStatus::from_raw(code << 8), stdout: vec![], stderr: stderr.into() }
        }

        #[test]
        fn a_folder_without_a_repository_reads_as_empty() {
            let dir = unique_test_dir("remote-no-repo");
            assert_eq!(read_as_remote(&dir, "echo reached").unwrap(), "");
            assert_eq!(read_as_remote(&dir.join("missing"), "echo reached").unwrap(), "");
            std::fs::remove_dir_all(&dir).ok();
        }

        #[test]
        fn a_broken_repository_is_an_error() {
            let dir = broken_repo("remote-broken");
            let error = read_as_remote(&dir, "echo reached").unwrap_err();
            assert!(error.message.contains("config"), "{}", error.message);
            std::fs::remove_dir_all(&dir).ok();
        }

        #[test]
        fn a_failing_command_in_a_good_repository_is_an_error() {
            let dir = diff_test_repo("remote-failing-command");
            assert_eq!(read_as_remote(&dir, "echo reached").unwrap(), "reached\n");
            assert!(read_as_remote(&dir, "echo partial; exit 3").is_err());
            std::fs::remove_dir_all(&dir).ok();
        }

        #[test]
        fn a_failed_connection_is_never_taken_for_a_missing_repository() {
            let error = remote_git_text(&ssh_result(255, "banner: not a git repository\nssh: connect to host box port 22: Connection timed out"));
            assert_eq!(error.unwrap_err().code, "ssh_error");
        }
    }
}
