use crate::commands::git_backend::{discover_repo, if_exists, read_remote_git, remote_git_output};
use crate::commands::git_diff::CommitId;
use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote};
use crate::AppError;
use serde::Serialize;

// Kept in the repository, so that it serves every worktree and goes away with the branch.
const BASE_KEY: &str = "atelier-base";

const DEFAULT_NAMES: [&str; 2] = ["main", "master"];

/// Where the work on a branch started.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BranchBase {
    /// `None` when no branch is checked out.
    pub branch: Option<String>,
    /// Such as `origin/main`. `None` when it is not known, so the user must choose.
    pub base: Option<String>,
    /// The commit that the branch shares with its base. `None` when they have none.
    pub commit: Option<CommitId>,
    /// Commits on the branch that its base does not have.
    pub commits: usize,
}

fn config_key(branch: &str) -> String {
    format!("branch.{branch}.{BASE_KEY}")
}

fn find_base_ref<'a>(repo: &'a git2::Repository, name: &str) -> Result<Option<git2::Reference<'a>>, git2::Error> {
    for full in [format!("refs/heads/{name}"), format!("refs/remotes/{name}")] {
        // A name that is not valid cannot exist.
        if !git2::Reference::is_valid_name(&full) {
            return Ok(None);
        }
        if let Some(found) = if_exists(repo.find_reference(&full))? {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

fn main_remote(repo: &git2::Repository) -> Result<Option<String>, git2::Error> {
    let remotes = repo.remotes()?;
    let names: Vec<&str> = remotes.iter().flatten().collect();
    Ok(match names[..] {
        [only] => Some(only.to_string()),
        _ => names.contains(&"origin").then(|| "origin".to_string()),
    })
}

fn default_base(repo: &git2::Repository) -> Result<Option<String>, git2::Error> {
    let mut candidates = Vec::new();
    if let Some(remote) = main_remote(repo)? {
        let head = if_exists(repo.find_reference(&format!("refs/remotes/{remote}/HEAD")))?;
        let named = head.as_ref().and_then(|head| head.symbolic_target()).and_then(|full| full.strip_prefix("refs/remotes/"));
        candidates.extend(named.map(str::to_string));
        candidates.extend(DEFAULT_NAMES.map(|name| format!("{remote}/{name}")));
    }
    candidates.extend(DEFAULT_NAMES.map(str::to_string));
    for name in candidates {
        if find_base_ref(repo, &name)?.is_some() {
            return Ok(Some(name));
        }
    }
    Ok(None)
}

// Not `head()`, which is an error for a branch without commits.
pub(crate) fn current_branch(repo: &git2::Repository) -> Result<Option<String>, git2::Error> {
    let head = repo.find_reference("HEAD")?;
    Ok(head.symbolic_target().and_then(|full| full.strip_prefix("refs/heads/")).map(str::to_string))
}

pub(crate) fn read_branch_base_blocking(folder: &str) -> Result<BranchBase, AppError> {
    let Some(repo) = discover_repo(folder)? else { return Ok(BranchBase::default()) };
    let branch = current_branch(&repo)?;
    let chosen = match &branch {
        Some(branch) => if_exists(repo.config()?.snapshot()?.get_string(&config_key(branch)))?,
        None => None,
    };
    let name = match chosen {
        Some(name) => Some(name),
        None => default_base(&repo)?,
    };
    let Some(name) = name else { return Ok(BranchBase { branch, ..Default::default() }) };
    let Some(base_ref) = find_base_ref(&repo, &name)? else { return Ok(BranchBase { branch, ..Default::default() }) };
    let base = base_ref.peel_to_commit()?.id();
    let Some(head) = if_exists(repo.head())? else {
        return Ok(BranchBase { branch, base: Some(name), ..Default::default() });
    };
    let head = head.peel_to_commit()?.id();
    let commit = if_exists(repo.merge_base(head, base))?.map(|id| CommitId::parse(&id.to_string())).transpose()?;
    let commits = repo.graph_ahead_behind(head, base)?.0;
    Ok(BranchBase { branch, base: Some(name), commit, commits })
}

#[tauri::command]
pub async fn read_branch_base(folder: String) -> Result<BranchBase, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_branch_base_blocking(&folder)).await.map_err(AppError::io)?
}

fn build_remote_branch_base_command(folder: &str) -> String {
    let f = remote_path_arg(folder);
    let names = DEFAULT_NAMES.join(" ");
    format!(
        "g() {{ git -C {f} \"$@\"; }}; \
         find() {{ for full in \"refs/heads/$1\" \"refs/remotes/$1\"; do \
             if g show-ref --verify --quiet \"$full\"; then printf '%s' \"$full\"; return; fi; done; return 1; }}; \
         default() {{ remotes=$(g remote) || exit; \
             if printf '%s\\n' \"$remotes\" | grep -qx origin; then remote=origin; \
             elif [ \"$(printf '%s\\n' \"$remotes\" | wc -l)\" -eq 1 ]; then remote=$remotes; else remote=; fi; \
             if [ -n \"$remote\" ]; then \
                 named=$(g symbolic-ref -q \"refs/remotes/$remote/HEAD\"); named=${{named#refs/remotes/}}; \
                 for name in \"$named\" $(for n in {names}; do printf '%s ' \"$remote/$n\"; done); do \
                     if [ -n \"$name\" ] && find \"$name\" >/dev/null; then printf '%s' \"$name\"; return; fi; done; \
             fi; \
             for name in {names}; do if find \"$name\" >/dev/null; then printf '%s' \"$name\"; return; fi; done; }}; \
         branch=$(g symbolic-ref -q HEAD); branch=${{branch#refs/heads/}}; \
         base=; if [ -n \"$branch\" ]; then base=$(g config --get \"branch.$branch.{BASE_KEY}\") || [ $? -eq 1 ] || exit; fi; \
         [ -n \"$base\" ] || base=$(default) || exit; \
         ref=$(find \"$base\") || base=; \
         commit=; commits=0; \
         if [ -n \"$base\" ] && head=$(g rev-parse -q --verify 'HEAD^{{commit}}'); then \
             commit=$(g merge-base \"$head\" \"$ref\") || [ $? -eq 1 ] || exit; \
             commits=$(g rev-list --count \"$ref..$head\") || exit; \
         fi; \
         printf '%s\\n' \"$branch\" \"$base\" \"$commit\" \"$commits\""
    )
}

fn parse_remote_branch_base(text: &str) -> Result<BranchBase, AppError> {
    // No repository.
    if text.is_empty() {
        return Ok(BranchBase::default());
    }
    let cut_short = || AppError::ssh("could not read the base of this branch");
    let [branch, base, commit, commits] = text.lines().collect::<Vec<_>>()[..] else { return Err(cut_short()) };
    let non_empty = |text: &str| (!text.is_empty()).then(|| text.to_string());
    Ok(BranchBase {
        branch: non_empty(branch),
        base: non_empty(base),
        commit: non_empty(commit).map(|id| CommitId::parse(&id)).transpose()?,
        commits: commits.parse().map_err(|_| cut_short())?,
    })
}

pub(crate) fn read_remote_branch_base_blocking(host: &str, folder: &str) -> Result<BranchBase, AppError> {
    parse_remote_branch_base(&read_remote_git(host, folder, &build_remote_branch_base_command(folder))?)
}

#[tauri::command]
pub async fn read_remote_branch_base(host: String, folder: String) -> Result<BranchBase, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_branch_base_blocking(&host, &folder)).await.map_err(AppError::io)?
}

pub(crate) fn set_branch_base_blocking(folder: &str, branch: &str, base: &str) -> Result<(), AppError> {
    let repo = git2::Repository::discover(folder)?;
    if repo.find_branch(branch, git2::BranchType::Local).is_err() {
        return Err(AppError::git(format!("branch not found: {branch}")));
    }
    if find_base_ref(&repo, base)?.is_none() {
        return Err(AppError::git(format!("branch not found: {base}")));
    }
    repo.config()?.open_level(git2::ConfigLevel::Local)?.set_str(&config_key(branch), base)?;
    Ok(())
}

#[tauri::command]
pub async fn set_branch_base(folder: String, branch: String, base: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || set_branch_base_blocking(&folder, &branch, &base)).await.map_err(AppError::io)?
}

fn build_remote_set_branch_base_command(folder: &str, branch: &str, base: &str) -> String {
    let f = remote_path_arg(folder);
    let exists = |full: String| format!("git -C {f} show-ref --verify --quiet {}", shell_quote(&full));
    format!(
        "{} || {{ echo {} >&2; exit 1; }}; {{ {} || {}; }} || {{ echo {} >&2; exit 1; }}; git -C {f} config --local {} {}",
        exists(format!("refs/heads/{branch}")),
        shell_quote(&format!("branch not found: {branch}")),
        exists(format!("refs/heads/{base}")),
        exists(format!("refs/remotes/{base}")),
        shell_quote(&format!("branch not found: {base}")),
        shell_quote(&config_key(branch)),
        shell_quote(base),
    )
}

#[tauri::command]
pub async fn set_remote_branch_base(host: String, folder: String, branch: String, base: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let command = build_remote_set_branch_base_command(&folder, &branch, &base);
        check_ssh_output(&remote_git_output(&host, &folder, &command)?).map(|_| ()).map_err(AppError::ssh)
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_support::{commit_test_files, diff_test_repo, run_git, unique_test_dir};
    use std::path::{Path, PathBuf};

    struct Repo(PathBuf);

    impl Repo {
        fn new(tag: &str) -> Self {
            let dir = diff_test_repo(tag);
            commit_test_files(&dir, &[("a.txt", "one\n")]);
            run_git(&dir, &["config", "user.name", "Test"]);
            run_git(&dir, &["config", "user.email", "test@example.com"]);
            run_git(&dir, &["branch", "-M", "trunk"]);
            run_git(&dir, &["checkout", "-q", "-b", "feat/it's-here"]);
            Repo(dir)
        }

        fn commit(&self, message: &str) {
            run_git(&self.0, &["commit", "-q", "--allow-empty", "-m", message]);
        }

        fn remote_branch(&self, name: &str) {
            run_git(&self.0, &["update-ref", &format!("refs/remotes/{name}"), "trunk"]);
        }

        fn add_remote(&self, name: &str) {
            run_git(&self.0, &["remote", "add", name, "https://example.com/repo.git"]);
        }

        fn base(&self) -> Option<String> {
            read_both(&self.0).base
        }
    }

    impl Drop for Repo {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }

    #[cfg(unix)]
    fn run_as_remote(folder: &str, command: &str) -> Result<String, AppError> {
        let line = crate::commands::git_backend::build_remote_git_read(folder, command);
        crate::commands::git_backend::remote_git_text(&std::process::Command::new("sh").arg("-c").arg(line).output().unwrap())
    }

    // Every case is read by the local command and by the remote script, which must agree.
    fn read_both(dir: &Path) -> BranchBase {
        let folder = dir.to_str().unwrap();
        let local = read_branch_base_blocking(folder).unwrap();
        #[cfg(unix)]
        assert_eq!(parse_remote_branch_base(&run_as_remote(folder, &build_remote_branch_base_command(folder)).unwrap()).unwrap(), local);
        local
    }

    #[test]
    fn the_default_branch_of_the_remote_comes_first() {
        let repo = Repo::new("base_default");
        assert_eq!(repo.base(), None, "nothing to go by");
        run_git(&repo.0, &["branch", "master", "trunk"]);
        assert_eq!(repo.base().as_deref(), Some("master"));
        run_git(&repo.0, &["branch", "main", "trunk"]);
        assert_eq!(repo.base().as_deref(), Some("main"));
        repo.add_remote("upstream");
        repo.remote_branch("upstream/main");
        assert_eq!(repo.base().as_deref(), Some("upstream/main"));
        repo.add_remote("origin");
        repo.remote_branch("origin/main");
        repo.remote_branch("origin/develop");
        assert_eq!(repo.base().as_deref(), Some("origin/main"));
        run_git(&repo.0, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop"]);
        assert_eq!(repo.base().as_deref(), Some("origin/develop"));
        run_git(&repo.0, &["update-ref", "-d", "refs/remotes/origin/develop"]);
        assert_eq!(repo.base().as_deref(), Some("origin/main"), "the named branch is gone");
    }

    #[test]
    fn counts_from_the_commit_shared_with_the_base() {
        let repo = Repo::new("base_commits");
        run_git(&repo.0, &["branch", "main", "trunk"]);
        let shared = git2::Repository::open(&repo.0).unwrap().revparse_single("main").unwrap().id().to_string();
        repo.commit("first");
        repo.commit("second");
        run_git(&repo.0, &["checkout", "-q", "main"]);
        repo.commit("elsewhere");
        run_git(&repo.0, &["checkout", "-q", "feat/it's-here"]);
        let expected = BranchBase {
            branch: Some("feat/it's-here".into()),
            base: Some("main".into()),
            commit: Some(CommitId::parse(&shared).unwrap()),
            commits: 2,
        };
        assert_eq!(read_both(&repo.0), expected);
        run_git(&repo.0, &["checkout", "-q", "--detach"]);
        assert_eq!(read_both(&repo.0), BranchBase { branch: None, ..expected });
    }

    #[test]
    fn a_chosen_base_is_kept_for_its_branch_and_never_replaced_by_a_guess() {
        let repo = Repo::new("base_chosen");
        let folder = repo.0.to_str().unwrap();
        run_git(&repo.0, &["branch", "main", "trunk"]);
        run_git(&repo.0, &["branch", "release", "trunk"]);
        set_branch_base_blocking(folder, "feat/it's-here", "release").unwrap();
        assert_eq!(repo.base().as_deref(), Some("release"));
        run_git(&repo.0, &["checkout", "-q", "-b", "other"]);
        assert_eq!(repo.base().as_deref(), Some("main"));
        run_git(&repo.0, &["checkout", "-q", "feat/it's-here"]);
        run_git(&repo.0, &["branch", "-D", "release"]);
        assert_eq!(repo.base(), None);
        run_git(&repo.0, &["checkout", "-q", "main"]);
        run_git(&repo.0, &["branch", "-D", "feat/it's-here"]);
        run_git(&repo.0, &["checkout", "-q", "-b", "feat/it's-here"]);
        assert_eq!(repo.base().as_deref(), Some("main"), "forgotten with the branch");
    }

    #[test]
    fn only_a_branch_that_exists_can_be_chosen() {
        let repo = Repo::new("base_invalid");
        let folder = repo.0.to_str().unwrap();
        for (branch, base) in [("feat/it's-here", "missing"), ("missing", "trunk"), ("feat/it's-here", "--bad name")] {
            assert!(set_branch_base_blocking(folder, branch, base).is_err());
            #[cfg(unix)]
            assert!(run_as_remote(folder, &build_remote_set_branch_base_command(folder, branch, base)).is_err());
        }
        assert_eq!(repo.base(), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_base_chosen_remotely_is_read_the_same() {
        let repo = Repo::new("base_remote_chosen");
        let folder = repo.0.to_str().unwrap();
        repo.remote_branch("origin/it's-$(here)");
        run_as_remote(folder, &build_remote_set_branch_base_command(folder, "feat/it's-here", "origin/it's-$(here)")).unwrap();
        assert_eq!(repo.base().as_deref(), Some("origin/it's-$(here)"));
    }

    #[test]
    fn histories_without_a_shared_commit_have_no_starting_point() {
        let repo = Repo::new("base_unrelated");
        run_git(&repo.0, &["branch", "main", "trunk"]);
        run_git(&repo.0, &["checkout", "-q", "--orphan", "fresh"]);
        let unborn = read_both(&repo.0);
        assert_eq!((unborn.branch.as_deref(), unborn.base.as_deref(), unborn.commit), (Some("fresh"), Some("main"), None));
        repo.commit("unrelated");
        let unrelated = read_both(&repo.0);
        assert_eq!((unrelated.commit, unrelated.commits), (None, 1));
    }

    #[test]
    fn a_folder_without_a_repository_has_no_base() {
        let dir = unique_test_dir("base_no_repo");
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(read_both(&dir), BranchBase::default());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_remote_answer_that_was_cut_short_is_an_error() {
        assert!(parse_remote_branch_base("main\norigin/main\n").is_err());
    }
}
