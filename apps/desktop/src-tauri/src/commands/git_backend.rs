use crate::commands::git_branches::GitBranchInfo;
use crate::AppError;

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
}
