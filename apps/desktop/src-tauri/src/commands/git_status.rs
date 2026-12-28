use crate::commands::git_backend::{discover_repo, read_remote_git};
use crate::commands::git_diff::head_tree;
use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::AppError;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;

// Local git status/diff run in-process via libgit2 (no `git` subprocess). On Windows
// spawning git pops a console window — Git's PATH launcher re-spawns the real binary as
// a grandchild that CREATE_NO_WINDOW can't reach. In-process reads sidestep that class
// of bug entirely and don't depend on a `git` install. Remote (SSH) git stays shelled
// out — it runs on the remote host, where the console concern doesn't apply.

// Splits one `git status --porcelain` line into its index (x) column,
// worktree (y) column, and destination path — a rename's " -> " arrow is
// resolved to the path on its right, matching `git status`'s own reporting.
fn parse_porcelain_line(line: &str) -> Option<(char, char, String)> {
    if line.len() < 4 {
        return None;
    }
    let x = line.as_bytes()[0] as char;
    let y = line.as_bytes()[1] as char;
    let path = line[3..].trim();
    let file_path = path.find(" -> ").map(|pos| path[pos + 4..].to_string()).unwrap_or_else(|| path.to_string());
    Some((x, y, file_path))
}

fn parse_git_status(output: &[u8]) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    for line in String::from_utf8_lossy(output).lines() {
        let Some((x, y, path)) = parse_porcelain_line(line) else { continue };
        let status = if x != ' ' { x } else { y };
        map.insert(path, status.to_string());
    }
    map
}

// Collapse a libgit2 status bitset to the single porcelain-style char the UI consumes,
// preferring the index (staged) state over the worktree state, as `git status` does.
fn status_char(s: git2::Status) -> Option<&'static str> {
    use git2::Status as S;
    if s.contains(S::CONFLICTED) {
        return Some("U");
    }
    let index = if s.contains(S::INDEX_NEW) { Some("A") }
        else if s.contains(S::INDEX_MODIFIED) { Some("M") }
        else if s.contains(S::INDEX_DELETED) { Some("D") }
        else if s.contains(S::INDEX_RENAMED) { Some("R") }
        else if s.contains(S::INDEX_TYPECHANGE) { Some("T") }
        else { None };
    index.or_else(|| {
        if s.contains(S::WT_NEW) { Some("?") }
        else if s.contains(S::WT_MODIFIED) { Some("M") }
        else if s.contains(S::WT_DELETED) { Some("D") }
        else if s.contains(S::WT_RENAMED) { Some("R") }
        else if s.contains(S::WT_TYPECHANGE) { Some("T") }
        else { None }
    })
}

// What git reports for one path. Both flags are set on a partly staged file,
// neither on a conflicted one.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct PathStatus {
    pub(crate) code: String,
    pub(crate) staged: bool,
    pub(crate) unstaged: bool,
}

// A path can come up twice: staged as deleted (or renamed away), then recreated.
pub(crate) fn record_path_status(by_path: &mut HashMap<String, PathStatus>, path: &str, status: PathStatus) {
    match by_path.get_mut(path) {
        Some(known) => {
            if status.staged {
                known.code = status.code;
            }
            known.staged |= status.staged;
            known.unstaged |= status.unstaged;
        }
        None => {
            by_path.insert(path.to_string(), status);
        }
    }
}

fn worktree_changed(s: git2::Status) -> bool {
    use git2::Status as S;
    s.intersects(S::WT_NEW | S::WT_MODIFIED | S::WT_DELETED | S::WT_RENAMED | S::WT_TYPECHANGE)
}

fn index_staged(s: git2::Status) -> bool {
    use git2::Status as S;
    s.intersects(S::INDEX_NEW | S::INDEX_MODIFIED | S::INDEX_DELETED | S::INDEX_RENAMED | S::INDEX_TYPECHANGE)
}

// A single libgit2 status scan's results — `git_repo_info_blocking`'s dirty
// count, `read_git_status`'s status map, and `read_git_diff_blocking`'s
// per-file stage state all used to run this same scan separately; a repo
// with a large untracked tree paid for the `recurse_untracked_dirs` walk
// twice per diff refresh.
#[derive(Default)]
pub(crate) struct GitStatusScan {
    pub(crate) by_path: HashMap<String, PathStatus>,
    // Count of changed entries as libgit2 itself enumerates them (one per
    // rename, not two) — kept separate from `by_path.len()` because a
    // rename is indexed under *two* keys there (see below), which would
    // otherwise double-count it.
    pub(crate) count: usize,
}

pub(crate) fn git_statuses(folder: &str) -> Result<GitStatusScan, git2::Error> {
    let repo = git2::Repository::discover(folder)?;
    // The scan itself takes a HEAD whose commit is lost for one without commits.
    head_tree(&repo)?;
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .renames_head_to_index(true)
        .renames_index_to_workdir(true);
    let mut by_path = HashMap::new();
    let mut count = 0;
    for entry in repo.statuses(Some(&mut opts))?.iter() {
        let Some(c) = status_char(entry.status()) else { continue };
        count += 1;
        let status = PathStatus {
            code: c.to_string(),
            staged: index_staged(entry.status()),
            unstaged: worktree_changed(entry.status()),
        };
        let head_to_index = entry.head_to_index();
        let new_path = head_to_index.as_ref().and_then(|d| d.new_file().path()).and_then(|p| p.to_str());
        // `StatusEntry::path()` resolves to a rename's *old* path (git2 reads
        // `head_to_index`'s `old_file` when present) — but the diff-based
        // FileDiff list this feeds into keys a rename by its *new* path, so
        // without also indexing the new path here, that row's status/staged
        // lookup would silently miss and fall back to a default.
        if let Some(path) = entry.path() {
            // The old path is gone in full; later edits belong to the new one.
            let renamed_away = new_path.is_some_and(|new_path| new_path != path);
            let unstaged = status.unstaged && !renamed_away;
            record_path_status(&mut by_path, path, PathStatus { unstaged, ..status.clone() });
        }
        if let Some(new_path) = new_path {
            record_path_status(&mut by_path, new_path, status);
        }
    }
    Ok(GitStatusScan { by_path, count })
}

// A folder that simply isn't a git repo yet is a legitimate "nothing here"
// result (matching the remote twin, which folds a failed `is-inside-work-tree`
// probe into the same empty response) — only propagated as an `Err` when
// libgit2 actually failed to read a repo it did find (corrupt repo,
// permissions failure), which is what these functions exist to surface.
pub(crate) fn is_repo_not_found(e: &git2::Error) -> bool {
    e.code() == git2::ErrorCode::NotFound
}

fn read_git_status_blocking(folder: &str) -> Result<std::collections::HashMap<String, String>, AppError> {
    if discover_repo(folder)?.is_none() {
        return Ok(std::collections::HashMap::new());
    }
    Ok(git_statuses(folder)?.by_path.into_iter().map(|(path, status)| (path, status.code)).collect())
}

#[tauri::command]
pub async fn read_git_status(folder: String) -> Result<std::collections::HashMap<String, String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_git_status_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

#[derive(Serialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktreeInfo {
    pub path: String,
    pub branch: Option<String>,
    // The repository's main worktree, which `git worktree remove` refuses.
    // Only the remote listing can include it: locally `Repository::worktrees`
    // enumerates linked worktrees alone.
    pub is_main: bool,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoInfo {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub dirty_count: usize,
    // Other worktrees linked to this repo, excluding `folder` itself — the
    // candidates for the "also add N worktrees" bulk-import offer.
    pub worktrees: Vec<GitWorktreeInfo>,
    // `git rev-parse --show-prefix` form: "" at the root, else "sub/dir/".
    pub repo_prefix: String,
    /// `folder` is in a linked worktree, not in the main one.
    pub is_linked: bool,
}

fn repo_branch(repo: &git2::Repository) -> Option<String> {
    repo.head().ok()?.shorthand().map(str::to_string)
}

// Linked worktrees of `repo`, excluding whichever one resolves to `folder`
// itself — readable from any of them, since `Repository::worktrees` reads
// through the shared commondir regardless of which checkout you're in.
fn git_worktrees(repo: &git2::Repository, folder: &Path) -> Vec<GitWorktreeInfo> {
    // Canonicalize only for the self-exclusion comparison: on Windows,
    // `fs::canonicalize` prepends the `\\?\` verbatim prefix, which would
    // otherwise leak into the path returned to the frontend and break its
    // string-equality comparisons against folders stored in their original,
    // non-canonicalized form (see `Project.folders`, `addFolder`).
    let canon_folder = std::fs::canonicalize(folder).ok();
    let Ok(names) = repo.worktrees() else { return Vec::new() };
    names
        .iter()
        .flatten()
        .filter_map(|name| repo.find_worktree(name).ok())
        .filter_map(|wt| {
            let raw_path = wt.path().to_path_buf();
            let is_self = match (&canon_folder, std::fs::canonicalize(&raw_path)) {
                (Some(a), Ok(b)) => *a == b,
                _ => false,
            };
            if is_self {
                return None;
            }
            let branch = git2::Repository::open_from_worktree(&wt).ok().and_then(|r| repo_branch(&r));
            Some(GitWorktreeInfo { path: raw_path.to_string_lossy().replace('\\', "/"), branch, is_main: false })
        })
        .collect()
}

// Canonicalized so `\\?\` prefixes, drive-letter case and symlinks can't defeat `strip_prefix`.
pub(crate) fn repo_prefix(repo: &git2::Repository, folder: &Path) -> String {
    let workdir = repo.workdir().and_then(|w| std::fs::canonicalize(w).ok());
    let (Some(workdir), Ok(folder)) = (workdir, std::fs::canonicalize(folder)) else { return String::new() };
    let Ok(rel) = folder.strip_prefix(&workdir) else { return String::new() };
    rel.components().map(|c| format!("{}/", c.as_os_str().to_string_lossy())).collect()
}

// `folder`'s repo prefix, and a libgit2 pathspec that only pre-filters to it:
// libgit2 can't match a literal prefix (`?`/`*` cross `/`, a `\` escape doesn't
// take, control characters cut the pattern), so a prefix with glob or control
// characters gets match-all and callers must still check the prefix itself.
pub(crate) fn folder_scope(repo: &git2::Repository, folder: &Path) -> (String, String) {
    let prefix = repo_prefix(repo, folder);
    let literal = !prefix.chars().any(|c| c.is_control() || "[]*?\\!#".contains(c));
    let spec = if literal { format!("{prefix}*") } else { "*".to_string() };
    (prefix, spec)
}

fn git_repo_info_blocking(folder: &str) -> Result<GitRepoInfo, AppError> {
    let repo = match git2::Repository::discover(folder) {
        Ok(repo) => repo,
        Err(e) if is_repo_not_found(&e) => return Ok(GitRepoInfo::default()),
        Err(e) => return Err(e.into()),
    };
    let branch = repo_branch(&repo);
    let dirty_count = git_statuses(folder)?.count;
    let worktrees = git_worktrees(&repo, Path::new(folder));
    let repo_prefix = repo_prefix(&repo, Path::new(folder));
    Ok(GitRepoInfo { is_repo: true, branch, dirty_count, worktrees, repo_prefix, is_linked: repo.is_worktree() })
}

#[tauri::command]
pub async fn read_git_repo_info(folder: String) -> Result<GitRepoInfo, AppError> {
    tauri::async_runtime::spawn_blocking(move || git_repo_info_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

fn read_remote_git_status_inner(host: &str, folder: &str) -> Result<std::collections::HashMap<String, String>, AppError> {
    let text = read_remote_git(host, folder, &format!("git -C {} status --porcelain", remote_path_arg(folder)))?;
    Ok(parse_git_status(text.as_bytes()))
}

#[tauri::command]
pub async fn read_remote_git_status(host: String, folder: String) -> Result<std::collections::HashMap<String, String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_status_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

// Builds the remote repo-info probe script: reports whether `folder` is a git
// work tree, its current branch, its own canonical worktree root, its linked
// worktrees, and its porcelain status in one round trip. "REPO=" / "BRANCH="
// / "TOPLEVEL=" / "PREFIX=" markers (rather than positional lines) keep each line
// unambiguous even though branch can itself be empty (detached HEAD); the
// WORKTREES_BEGIN/END markers bracket `git worktree list --porcelain`'s own
// multi-line, blank-line-separated output so it can't be confused with the
// status lines that follow it. TOPLEVEL is `rev-parse --show-toplevel` rather
// than reusing `folder` verbatim for self-exclusion below, since `folder` can
// be a `~`-relative or otherwise non-canonical path that would never
// string-match the absolute paths `worktree list` reports.
fn build_remote_repo_info_command(folder: &str) -> String {
    let f = remote_path_arg(folder);
    let script = format!(
        "is_repo=$(git -C {f} rev-parse --is-inside-work-tree 2>/dev/null); \
         echo \"REPO=$is_repo\"; \
         if [ \"$is_repo\" = \"true\" ]; then \
             echo \"BRANCH=$(git -C {f} branch --show-current 2>/dev/null)\"; \
             echo \"TOPLEVEL=$(git -C {f} rev-parse --show-toplevel 2>/dev/null)\"; \
             echo \"PREFIX=$(git -C {f} rev-parse --show-prefix 2>/dev/null)\"; \
             echo WORKTREES_BEGIN; \
             git -C {f} worktree list --porcelain 2>/dev/null; \
             echo WORKTREES_END; \
             git -C {f} status --porcelain; \
         fi"
    );
    format!("bash -c {}", shell_quote(&script))
}

pub(crate) struct WorktreeEntry {
    pub path: String,
    pub branch_ref: Option<String>,
    pub is_gone: bool,
}

/// Reads `git worktree list --porcelain`.
pub(crate) fn parse_worktrees(text: &str) -> Vec<WorktreeEntry> {
    let mut entries: Vec<WorktreeEntry> = Vec::new();
    for line in text.lines() {
        if let Some(path) = line.strip_prefix("worktree ") {
            entries.push(WorktreeEntry { path: path.to_string(), branch_ref: None, is_gone: false });
        } else if let Some(entry) = entries.last_mut() {
            if let Some(name) = line.strip_prefix("branch ") {
                entry.branch_ref = Some(name.to_string());
            }
            entry.is_gone |= line.starts_with("prunable");
        }
    }
    entries
}

// Parses one `git worktree list --porcelain` record block into the linked
// worktrees, excluding `self_path` (the main worktree the listing always
// includes first) — matching `git_worktrees`'s local self-exclusion. Callers
// pass the remote's own `rev-parse --show-toplevel` resolution of the probed
// folder, not the folder string as stored (see `build_remote_repo_info_command`).
fn parse_remote_worktree_list(text: &str, self_path: &str) -> Vec<GitWorktreeInfo> {
    let folder = self_path.trim_end_matches('/');
    parse_worktrees(text)
        .into_iter()
        .enumerate()
        .filter(|(_, entry)| entry.path.trim_end_matches('/') != folder)
        .map(|(index, entry)| GitWorktreeInfo {
            path: entry.path,
            branch: entry.branch_ref.map(|name| name.strip_prefix("refs/heads/").unwrap_or(&name).to_string()),
            // The porcelain listing always puts the main worktree first.
            is_main: index == 0,
        })
        .collect()
}

// Splits `build_remote_repo_info_command`'s output into the bracketed
// `git worktree list --porcelain` text and everything after it (the status
// lines), for `parse_remote_worktree_list`/`parse_git_status` to parse
// independently.
fn extract_worktrees_section(text: &str) -> (String, String) {
    const BEGIN: &str = "WORKTREES_BEGIN\n";
    const END: &str = "WORKTREES_END";
    let Some(begin) = text.find(BEGIN) else { return (String::new(), text.to_string()) };
    let after_begin = &text[begin + BEGIN.len()..];
    let Some(end) = after_begin.find(END) else { return (String::new(), text.to_string()) };
    let worktrees_text = &after_begin[..end];
    let after_end = after_begin[end + END.len()..].strip_prefix('\n').unwrap_or(&after_begin[end + END.len()..]);
    (worktrees_text.to_string(), after_end.to_string())
}

// Defence in depth: the frontend joins this onto paths it opens.
fn is_safe_repo_prefix(prefix: &str) -> bool {
    !prefix.starts_with('/') && !prefix.split('/').any(|segment| segment == "..")
}

fn parse_remote_repo_info(text: &str, folder: &str) -> GitRepoInfo {
    if text.lines().next() != Some("REPO=true") {
        return GitRepoInfo::default();
    }
    let header_len = text.find("WORKTREES_BEGIN\n").unwrap_or(text.len());
    let (header, rest) = text.split_at(header_len);
    let field = |key: &str| {
        header.lines().find_map(|l| l.strip_prefix(key)).filter(|v| !v.is_empty()).map(str::to_string)
    };
    let branch = field("BRANCH=");
    let toplevel = field("TOPLEVEL=");
    let repo_prefix = field("PREFIX=").filter(|p| is_safe_repo_prefix(p)).unwrap_or_default();
    let (worktrees_text, status_text) = extract_worktrees_section(rest);
    let worktrees = parse_remote_worktree_list(&worktrees_text, toplevel.as_deref().unwrap_or(folder));
    let dirty_count = parse_git_status(status_text.as_bytes()).len();
    // The list leaves this one out.
    let is_linked = worktrees.iter().any(|worktree| worktree.is_main);
    GitRepoInfo { is_repo: true, branch, dirty_count, worktrees, repo_prefix, is_linked }
}

fn read_remote_git_repo_info_inner(host: &str, folder: &str) -> Result<GitRepoInfo, AppError> {
    let text = read_remote_git(host, folder, &build_remote_repo_info_command(folder))?;
    Ok(parse_remote_repo_info(&text, folder))
}

#[tauri::command]
pub async fn read_remote_git_repo_info(host: String, folder: String) -> Result<GitRepoInfo, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_repo_info_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

// Tracked (index) + untracked-not-ignored paths, for the command palette's
// fuzzy file-open — the full file set, unlike `git_statuses` which only
// reports files with a pending change. `Repository::discover` walks upward
// to the repo root, so index/status paths come back root-relative — a
// multi-root or monorepo `folder` that isn't itself the repo root (e.g. a
// workspace pointed at a package subdirectory) needs those paths rebased
// onto `folder` and filtered to it, so the result matches what the remote
// `git -C folder ls-files` variant already returns naturally.
fn git_all_files(folder: &str) -> Result<Vec<String>, git2::Error> {
    let repo = git2::Repository::discover(folder)?;
    // Canonicalizing is all-or-nothing: if either side fails, comparing a
    // canonical path against a raw one would never strip_prefix correctly,
    // silently falling back to unscoped repo-root-relative paths — fail
    // closed instead (empty list) rather than leak files outside `folder`.
    let prefix = match repo.workdir() {
        Some(workdir) => match (std::fs::canonicalize(workdir), std::fs::canonicalize(folder)) {
            (Ok(workdir), Ok(folder)) => folder
                .strip_prefix(&workdir)
                .ok()
                .filter(|p| !p.as_os_str().is_empty())
                .map(|p| format!("{}/", p.to_string_lossy().replace('\\', "/"))),
            _ => return Ok(Vec::new()),
        },
        None => None,
    };

    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(true);
    let statuses = repo.statuses(Some(&mut opts))?;
    let mut deleted: HashSet<String> = HashSet::new();
    let mut untracked: HashSet<String> = HashSet::new();
    for entry in statuses.iter() {
        let Some(p) = entry.path() else { continue };
        let s = entry.status();
        if s.contains(git2::Status::INDEX_DELETED) || s.contains(git2::Status::WT_DELETED) {
            deleted.insert(p.to_string());
        } else if s.contains(git2::Status::WT_NEW) {
            untracked.insert(p.to_string());
        }
    }

    let mut paths: HashSet<String> = HashSet::new();
    for entry in repo.index()?.iter() {
        if let Ok(p) = String::from_utf8(entry.path.clone()) {
            if !deleted.contains(&p) {
                paths.insert(p);
            }
        }
    }
    paths.extend(untracked);

    let mut list: Vec<String> = match &prefix {
        Some(prefix) => paths
            .into_iter()
            .filter_map(|p| p.strip_prefix(prefix.as_str()).map(|s| s.to_string()))
            .collect(),
        None => paths.into_iter().collect(),
    };
    list.sort();
    Ok(list)
}

fn read_workspace_files_blocking(folder: &str) -> Result<Vec<String>, AppError> {
    match git_all_files(folder) {
        Ok(files) => Ok(files),
        Err(e) if is_repo_not_found(&e) => Ok(Vec::new()),
        Err(e) => Err(e.into()),
    }
}

#[tauri::command]
pub async fn list_workspace_files(folder: String) -> Result<Vec<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_workspace_files_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

fn read_remote_workspace_files_inner(host: &str, folder: &str) -> Result<Vec<String>, AppError> {
    let output = ssh_exec(
        host,
        &format!(
            "git -C {} ls-files -z --cached --others --exclude-standard 2>/dev/null",
            remote_path_arg(folder)
        ),
    )
    .output()
    .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    let mut list: Vec<String> = String::from_utf8_lossy(&output.stdout)
        .split('\0')
        .filter(|l| !l.is_empty())
        .map(|s| s.to_string())
        .collect();
    list.sort();
    Ok(list)
}

#[tauri::command]
pub async fn list_remote_workspace_files(host: String, folder: String) -> Result<Vec<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_workspace_files_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_commit_ops::stage_git_file_blocking;
    use crate::commands::git_test_support::diff_test_repo;
    use git2::Status as S;

    #[test]
    fn folder_scope_pre_filters_only_a_literal_prefix() {
        let dir = diff_test_repo("folder-scope");
        let repo = git2::Repository::open(&dir).unwrap();
        #[allow(unused_mut)]
        let mut cases = vec![("", "", "*"), ("apps/web", "apps/web/", "apps/web/*"), ("app/[id]", "app/[id]/", "*"), ("a!b", "a!b/", "*")];
        #[cfg(unix)]
        cases.extend([("a*b", "a*b/", "*"), ("a\nb", "a\nb/", "*")]);
        for (folder, prefix, spec) in cases {
            std::fs::create_dir_all(dir.join(folder)).unwrap();
            assert_eq!(folder_scope(&repo, &dir.join(folder)), (prefix.to_string(), spec.to_string()), "{folder:?}");
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn untracked_maps_to_question_mark() {
        assert_eq!(status_char(S::WT_NEW), Some("?"));
    }

    #[test]
    fn staged_add_maps_to_a() {
        assert_eq!(status_char(S::INDEX_NEW), Some("A"));
    }

    #[test]
    fn worktree_modified_maps_to_m() {
        assert_eq!(status_char(S::WT_MODIFIED), Some("M"));
    }

    #[test]
    fn worktree_deleted_maps_to_d() {
        assert_eq!(status_char(S::WT_DELETED), Some("D"));
    }

    #[test]
    fn index_state_takes_precedence_over_worktree() {
        // staged-add then modified in worktree => "A" (the index char), like porcelain.
        assert_eq!(status_char(S::INDEX_NEW | S::WT_MODIFIED), Some("A"));
    }

    #[test]
    fn conflict_maps_to_u() {
        assert_eq!(status_char(S::CONFLICTED | S::WT_MODIFIED), Some("U"));
    }

    #[test]
    fn clean_entry_maps_to_none() {
        assert_eq!(status_char(S::CURRENT), None);
    }

    #[test]
    fn git_status_parses_porcelain_and_prefers_index() {
        let out = b" M src/a.rs\nA  src/b.rs\n?? new.txt\nR  old.txt -> renamed.txt\n";
        let map = parse_git_status(out);
        assert_eq!(map.get("src/a.rs").map(String::as_str), Some("M"));
        assert_eq!(map.get("src/b.rs").map(String::as_str), Some("A"));
        assert_eq!(map.get("new.txt").map(String::as_str), Some("?"));
        // Rename lines key on the destination path.
        assert_eq!(map.get("renamed.txt").map(String::as_str), Some("R"));
        assert!(!map.contains_key("old.txt"));
    }

    #[test]
    fn git_status_ignores_short_lines() {
        let map = parse_git_status(b"M\n\n M ok.rs\n");
        assert_eq!(map.len(), 1);
        assert_eq!(map.get("ok.rs").map(String::as_str), Some("M"));
    }

    #[test]
    fn workspace_files_includes_tracked_and_untracked_but_not_ignored() {
        let dir = diff_test_repo("files-list");
        std::fs::write(dir.join(".gitignore"), "ignored.txt\n").unwrap();
        std::fs::write(dir.join("untracked.txt"), "new\n").unwrap();
        std::fs::write(dir.join("ignored.txt"), "skip me\n").unwrap();

        let files = read_workspace_files_blocking(dir.to_str().unwrap()).unwrap();
        assert!(files.contains(&"tracked.txt".to_string()));
        assert!(files.contains(&"untracked.txt".to_string()));
        assert!(!files.contains(&"ignored.txt".to_string()));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn workspace_files_sorted_and_deduped() {
        let dir = diff_test_repo("files-list-sorted");
        std::fs::write(dir.join("zeta.txt"), "z\n").unwrap();
        std::fs::write(dir.join("alpha.txt"), "a\n").unwrap();

        let files = read_workspace_files_blocking(dir.to_str().unwrap()).unwrap();
        let mut sorted = files.clone();
        sorted.sort();
        assert_eq!(files, sorted);
        assert_eq!(files.iter().filter(|f| f.as_str() == "tracked.txt").count(), 1);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn workspace_files_on_non_repo_yields_empty() {
        let dir = std::env::temp_dir().join(format!(
            "atelier-not-a-repo-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(read_workspace_files_blocking(dir.to_str().unwrap()).unwrap().is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    // Corrupting the index (rather than removing the repo outright) forces a
    // real read failure past the "not a repo" case both these functions
    // already fold into an empty result — this is the "corrupt repo" failure
    // mode the ticket is about, and it must come back as `Err`, not `Ok(vec![])`
    // / `Ok(HashMap::new())`.
    #[test]
    fn read_workspace_files_blocking_errors_on_a_corrupt_index() {
        let dir = diff_test_repo("workspace-files-corrupt-index");
        std::fs::write(dir.join(".git").join("index"), b"not a valid index").unwrap();
        assert!(read_workspace_files_blocking(dir.to_str().unwrap()).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn read_git_status_blocking_errors_on_a_corrupt_index() {
        let dir = diff_test_repo("git-status-corrupt-index");
        std::fs::write(dir.join(".git").join("index"), b"not a valid index").unwrap();
        assert!(read_git_status_blocking(dir.to_str().unwrap()).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn git_repo_info_blocking_errors_on_a_corrupt_index() {
        let dir = diff_test_repo("repo-info-corrupt-index");
        std::fs::write(dir.join(".git").join("index"), b"not a valid index").unwrap();
        assert!(git_repo_info_blocking(dir.to_str().unwrap()).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn repo_info_on_non_repo_reports_not_a_repo() {
        let dir = std::env::temp_dir().join(format!(
            "atelier-repo-info-non-repo-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let info = git_repo_info_blocking(dir.to_str().unwrap()).unwrap();
        assert!(!info.is_repo);
        assert_eq!(info.branch, None);
        assert_eq!(info.dirty_count, 0);
        assert!(info.worktrees.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn repo_info_on_clean_repo_reports_branch_and_no_dirty_files() {
        let dir = diff_test_repo("repo-info-clean");
        let info = git_repo_info_blocking(dir.to_str().unwrap()).unwrap();
        assert!(info.is_repo);
        assert!(info.branch.is_some());
        assert_eq!(info.dirty_count, 0);
        assert!(info.worktrees.is_empty());
        assert_eq!(info.repo_prefix, "");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn repo_info_reports_a_subdirectory_folder_s_prefix_inside_the_repo() {
        let dir = diff_test_repo("repo-info-prefix");
        let sub = dir.join("packages").join("app");
        std::fs::create_dir_all(&sub).unwrap();
        let info = git_repo_info_blocking(sub.to_str().unwrap()).unwrap();
        assert_eq!(info.repo_prefix, "packages/app/");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn repo_prefix_is_empty_for_a_folder_outside_the_workdir() {
        let dir = diff_test_repo("repo-prefix-outside");
        let outside = diff_test_repo("repo-prefix-outside-other");
        let repo = git2::Repository::open(&dir).unwrap();
        assert_eq!(repo_prefix(&repo, &outside), "");
        assert_eq!(repo_prefix(&repo, &dir.join("missing")), "");
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&outside).ok();
    }

    #[test]
    fn repo_prefix_is_empty_for_a_bare_repo() {
        let dir = diff_test_repo("repo-prefix-bare");
        let bare = git2::Repository::init_bare(dir.join("bare.git")).unwrap();
        assert_eq!(repo_prefix(&bare, &dir), "");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn repo_info_counts_dirty_files() {
        let dir = diff_test_repo("repo-info-dirty");
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        std::fs::write(dir.join("untracked.txt"), "new\n").unwrap();
        let info = git_repo_info_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(info.dirty_count, 2);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn repo_info_counts_a_staged_rename_once_not_twice() {
        // git_statuses indexes a rename under both its old and new path (so
        // the diff pipeline's new-path lookups succeed) — dirty_count must
        // not double-count it as a result.
        let dir = diff_test_repo("repo-info-dirty-rename");
        std::fs::rename(dir.join("tracked.txt"), dir.join("renamed.txt")).unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "renamed.txt").unwrap();
        let info = git_repo_info_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(info.dirty_count, 1);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn repo_info_lists_linked_worktrees_excluding_self() {
        let dir = diff_test_repo("repo-info-worktrees");
        let wt_dir = dir.parent().unwrap().join(format!("{}-wt", dir.file_name().unwrap().to_str().unwrap()));
        let repo = git2::Repository::open(&dir).unwrap();
        repo.worktree("feature-x", &wt_dir, None).unwrap();

        let info = git_repo_info_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(info.worktrees.len(), 1);
        assert!(info.worktrees[0].path.ends_with("-wt"));
        // The reported path must be the plain path the caller can round-trip
        // through `addFolder`/`createWorkspace`, not `fs::canonicalize`'s
        // Windows `\\?\` verbatim-prefixed form — that would never match a
        // folder string stored by the frontend's own (non-canonicalizing)
        // folder picker, breaking the "already added" dedup check.
        assert!(!info.worktrees[0].path.contains("?"), "worktree path must not carry a \\\\?\\ verbatim prefix");

        let info_from_wt = git_repo_info_blocking(wt_dir.to_str().unwrap()).unwrap();
        assert!(info_from_wt.worktrees.is_empty(), "the main checkout should be excluded when probed from the worktree");
        assert_eq!((info.is_linked, info_from_wt.is_linked), (false, true));

        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&wt_dir).ok();
    }

    #[test]
    fn workspace_files_scoped_to_a_subdirectory_root_are_relative_to_it_not_the_repo_root() {
        // A workspace folder pointed at a package subdirectory (multi-root /
        // monorepo case) is not itself the repo root — `Repository::discover`
        // still walks up and finds it, so the result must be rebased onto the
        // subdirectory and exclude files outside it, not the repo-root-relative
        // paths libgit2 returns natively.
        let dir = diff_test_repo("subdir-scope");
        std::fs::create_dir_all(dir.join("pkg")).unwrap();
        std::fs::write(dir.join("pkg").join("inside.txt"), "in\n").unwrap();
        std::fs::write(dir.join("outside.txt"), "out\n").unwrap();

        let files = read_workspace_files_blocking(dir.join("pkg").to_str().unwrap()).unwrap();
        assert!(files.contains(&"inside.txt".to_string()));
        assert!(!files.iter().any(|f| f.contains("outside.txt")));
        assert!(!files.iter().any(|f| f.contains("tracked.txt")));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn workspace_files_excludes_deleted_files() {
        let dir = diff_test_repo("deleted-files");
        std::fs::remove_file(dir.join("tracked.txt")).unwrap();

        let files = read_workspace_files_blocking(dir.to_str().unwrap()).unwrap();
        assert!(!files.contains(&"tracked.txt".to_string()));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_git_status_inner_returns_err_for_unreachable_host() {
        assert!(read_remote_git_status_inner("nonexistent-host-for-test", "/tmp").is_err());
    }

    #[test]
    fn remote_workspace_files_inner_returns_err_for_unreachable_host() {
        // Only covers the error path: an unreachable SSH host yields Err.
        // SSH command construction is not asserted here.
        let result = read_remote_workspace_files_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn parse_porcelain_line_splits_index_worktree_and_path() {
        assert_eq!(parse_porcelain_line(" M src/a.rs"), Some((' ', 'M', "src/a.rs".to_string())));
        assert_eq!(parse_porcelain_line("A  src/b.rs"), Some(('A', ' ', "src/b.rs".to_string())));
        assert_eq!(parse_porcelain_line("R  old.txt -> renamed.txt"), Some(('R', ' ', "renamed.txt".to_string())));
        assert_eq!(parse_porcelain_line("xx"), None);
    }

    #[test]
    fn parse_remote_repo_info_reports_not_a_repo() {
        let info = parse_remote_repo_info("REPO=false\n", "/repo");
        assert!(!info.is_repo);
        assert_eq!(info.branch, None);
    }

    #[test]
    fn parse_remote_repo_info_parses_branch_and_dirty_count() {
        let text = "REPO=true\nBRANCH=main\nTOPLEVEL=/repo\nPREFIX=\nWORKTREES_BEGIN\nworktree /repo\nHEAD abc\nbranch refs/heads/main\nWORKTREES_END\n M src/a.rs\n?? new.txt\n";
        let info = parse_remote_repo_info(text, "/repo");
        assert!(info.is_repo);
        assert_eq!(info.branch.as_deref(), Some("main"));
        assert_eq!(info.dirty_count, 2);
        assert!(info.worktrees.is_empty());
        assert_eq!(info.repo_prefix, "");
    }

    #[test]
    fn parse_remote_repo_info_reads_the_folder_s_prefix_inside_the_repo() {
        let text = "REPO=true\nBRANCH=main\nTOPLEVEL=/repo\nPREFIX=my packages/app/\nWORKTREES_BEGIN\nWORKTREES_END\n";
        assert_eq!(parse_remote_repo_info(text, "/repo/my packages/app").repo_prefix, "my packages/app/");
    }

    #[test]
    fn parse_remote_repo_info_without_a_prefix_line_still_parses_the_rest() {
        let text = "REPO=true\nBRANCH=main\nTOPLEVEL=/repo\nWORKTREES_BEGIN\n\
worktree /repo\nHEAD abc\nbranch refs/heads/main\n\n\
worktree /repo-wt\nHEAD def\nbranch refs/heads/feature\n\
WORKTREES_END\n M src/a.rs\n";
        let info = parse_remote_repo_info(text, "/repo");
        assert_eq!(info.repo_prefix, "");
        assert_eq!(info.branch.as_deref(), Some("main"));
        assert_eq!(info.worktrees.len(), 1);
        assert_eq!(info.dirty_count, 1);
    }

    #[test]
    fn parse_remote_repo_info_rejects_an_absolute_or_escaping_prefix() {
        for prefix in ["/etc/", "../", "a/../../"] {
            let text = format!("REPO=true\nBRANCH=main\nTOPLEVEL=/repo\nPREFIX={prefix}\nWORKTREES_BEGIN\nWORKTREES_END\n");
            assert_eq!(parse_remote_repo_info(&text, "/repo").repo_prefix, "", "{prefix}");
        }
    }

    #[test]
    fn remote_repo_info_command_prints_the_prefix_after_the_toplevel() {
        let cmd = build_remote_repo_info_command("/repo/sub");
        let toplevel = cmd.find("TOPLEVEL=").unwrap();
        let prefix = cmd.find("PREFIX=").unwrap();
        let worktrees = cmd.find("WORKTREES_BEGIN").unwrap();
        assert!(toplevel < prefix && prefix < worktrees);
        assert!(cmd.contains("rev-parse --show-prefix"));
    }

    #[test]
    fn parse_remote_repo_info_detached_head_yields_no_branch() {
        let text = "REPO=true\nBRANCH=\nTOPLEVEL=/repo\nPREFIX=\nWORKTREES_BEGIN\nWORKTREES_END\n";
        let info = parse_remote_repo_info(text, "/repo");
        assert!(info.is_repo);
        assert_eq!(info.branch, None);
    }

    #[test]
    fn parse_remote_repo_info_lists_linked_worktrees_excluding_self() {
        let text = "REPO=true\nBRANCH=main\nTOPLEVEL=/repo\nPREFIX=\nWORKTREES_BEGIN\n\
worktree /repo\nHEAD abc\nbranch refs/heads/main\n\n\
worktree /repo-wt\nHEAD def\nbranch refs/heads/feature\n\
WORKTREES_END\n M src/a.rs\n";
        let info = parse_remote_repo_info(text, "/repo");
        assert_eq!(info.worktrees, vec![GitWorktreeInfo { path: "/repo-wt".to_string(), branch: Some("feature".to_string()), is_main: false }]);
        assert_eq!(info.dirty_count, 1);
        assert!(!info.is_linked);
        assert!(parse_remote_repo_info(&text.replace("TOPLEVEL=/repo", "TOPLEVEL=/repo-wt"), "/repo-wt").is_linked);
    }

    #[test]
    fn parse_remote_repo_info_self_excludes_via_toplevel_not_the_raw_folder_string() {
        // `folder` as stored can be `~`-relative or otherwise non-canonical;
        // self-exclusion must key on the remote's own TOPLEVEL resolution, not
        // a naive string compare against `folder`.
        let text = "REPO=true\nBRANCH=main\nTOPLEVEL=/home/u/repo\nPREFIX=\nWORKTREES_BEGIN\n\
worktree /home/u/repo\nHEAD abc\nbranch refs/heads/main\n\n\
worktree /home/u/repo-wt\nHEAD def\nbranch refs/heads/feature\n\
WORKTREES_END\n";
        let info = parse_remote_repo_info(text, "~/repo");
        assert_eq!(
            info.worktrees,
            vec![GitWorktreeInfo { path: "/home/u/repo-wt".to_string(), branch: Some("feature".to_string()), is_main: false }]
        );
    }

    #[test]
    fn parse_remote_worktree_list_marks_detached_worktrees_branchless() {
        let text = "worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree /repo-detached\nHEAD def\ndetached\n";
        let worktrees = parse_remote_worktree_list(text, "/repo");
        assert_eq!(worktrees, vec![GitWorktreeInfo { path: "/repo-detached".to_string(), branch: None, is_main: false }]);
    }

    #[test]
    fn parse_remote_worktree_list_flags_the_main_worktree_when_probed_from_a_linked_one() {
        let text = "worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree /repo-wt\nHEAD def\nbranch refs/heads/feature\n";
        let worktrees = parse_remote_worktree_list(text, "/repo-wt");
        assert_eq!(worktrees, vec![GitWorktreeInfo { path: "/repo".to_string(), branch: Some("main".to_string()), is_main: true }]);
    }

    #[test]
    fn extract_worktrees_section_splits_worktree_block_from_status() {
        let text = "WORKTREES_BEGIN\nworktree /repo\nWORKTREES_END\n M a.rs\n";
        let (worktrees, status) = extract_worktrees_section(text);
        assert_eq!(worktrees, "worktree /repo\n");
        assert_eq!(status, " M a.rs\n");
    }

    #[test]
    fn extract_worktrees_section_missing_markers_treats_everything_as_status() {
        let text = " M a.rs\n";
        let (worktrees, status) = extract_worktrees_section(text);
        assert_eq!(worktrees, "");
        assert_eq!(status, " M a.rs\n");
    }

    #[test]
    fn remote_git_repo_info_inner_returns_err_for_unreachable_host() {
        let result = read_remote_git_repo_info_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn git_status_reports_a_missing_head_object_rather_than_no_changes() {
        let (dir, hashes) = crate::commands::git_test_support::commit_log_test_repo("status-lost-head", 1);
        crate::commands::git_test_support::remove_object(&dir, &hashes[0]);
        assert!(read_git_status_blocking(dir.to_str().unwrap()).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn remote_repo_info_reports_a_failed_status_scan_with_gits_message() {
        let dir = crate::commands::git_test_support::diff_test_repo("remote-info-broken-index");
        let command = build_remote_repo_info_command(dir.to_str().unwrap());
        let read = || crate::commands::git_test_support::read_as_remote(&dir, &command);
        assert!(parse_remote_repo_info(&read().unwrap(), "/repo").is_repo);
        std::fs::write(dir.join(".git/index"), "garbage").unwrap();
        assert!(read().unwrap_err().message.contains("index"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
