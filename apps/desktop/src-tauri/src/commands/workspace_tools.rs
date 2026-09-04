use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::AppError;
use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;
use std::process::Command;

// Whole-file stage/unstage only (no hunk-level staging) — see FileDiff.staged
// and stage_git_file/unstage_git_file below.

// Local git status/diff run in-process via libgit2 (no `git` subprocess). On Windows
// spawning git pops a console window — Git's PATH launcher re-spawns the real binary as
// a grandchild that CREATE_NO_WINDOW can't reach. In-process reads sidestep that class
// of bug entirely and don't depend on a `git` install. Remote (SSH) git stays shelled
// out — it runs on the remote host, where the console concern doesn't apply.

#[derive(Serialize)]
pub struct NpmScript {
    pub name: String,
    pub command: String,
}

#[derive(Serialize)]
pub struct NpmScriptsResult {
    pub package_manager: String,
    pub scripts: Vec<NpmScript>,
}

#[derive(Serialize)]
pub struct RunConfig {
    pub run_command: String,
    pub run_args_prefix: Vec<String>,
}

// ── Makefile helpers ────────────────────────────────────────────────────────

fn parse_makefile_targets(content: &str) -> Vec<String> {
    content
        .lines()
        .filter_map(|line| {
            if line.starts_with(|c: char| c.is_whitespace() || c == '#') {
                return None;
            }
            let colon_pos = line.find(':')?;
            let target = line[..colon_pos].trim();
            if target.is_empty()
                || target.starts_with('.')
                || target.contains('%')
                || target.contains('$')
                || target.contains('=')
                || target.contains(' ')
            {
                return None;
            }
            Some(target.to_string())
        })
        .collect()
}

fn parse_include_paths(content: &str) -> Vec<String> {
    let mut paths = Vec::new();
    for line in content.lines() {
        let trimmed = line.trim_start();
        let rest = if let Some(r) = trimmed.strip_prefix("include ") { r }
                   else if let Some(r) = trimmed.strip_prefix("-include ") { r }
                   else if let Some(r) = trimmed.strip_prefix("sinclude ") { r }
                   else { continue };
        for token in rest.split_whitespace() {
            if !token.contains('$') && !token.contains('*') && !token.contains('?') {
                paths.push(token.to_string());
            }
        }
    }
    paths
}

fn collect_local_makefile_targets(path: &Path, visited: &mut HashSet<std::path::PathBuf>) -> Vec<String> {
    let Ok(canon) = path.canonicalize() else { return vec![] };
    if !visited.insert(canon) { return vec![] }
    let Ok(content) = std::fs::read_to_string(path) else { return vec![] };
    let dir = path.parent().unwrap_or(Path::new("."));
    let mut targets = parse_makefile_targets(&content);
    for inc in parse_include_paths(&content) {
        targets.extend(collect_local_makefile_targets(&dir.join(&inc), visited));
    }
    targets
}

fn collect_remote_makefile_targets(
    host: &str,
    dir: &str,
    content: &str,
    visited: &mut HashSet<String>,
) -> Vec<String> {
    let mut targets = parse_makefile_targets(content);
    for inc in parse_include_paths(content) {
        let path = if inc.starts_with('/') {
            inc.clone()
        } else {
            format!("{}/{}", dir.trim_end_matches('/'), inc)
        };
        if !visited.insert(path.clone()) {
            continue;
        }
        let Ok(out) = ssh_exec(host, &format!("cat {} 2>/dev/null", remote_path_arg(&path))).output()
        else { continue };
        if out.status.success() {
            let inc_content = String::from_utf8_lossy(&out.stdout).to_string();
            let inc_dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or(dir);
            targets.extend(collect_remote_makefile_targets(host, inc_dir, &inc_content, visited));
        }
    }
    targets
}

fn parse_npm_scripts(json: &serde_json::Value) -> Vec<NpmScript> {
    json.get("scripts")
        .and_then(|s| s.as_object())
        .map(|map| {
            let mut list: Vec<NpmScript> = map
                .iter()
                .map(|(name, cmd)| NpmScript {
                    name: name.clone(),
                    command: cmd.as_str().unwrap_or("").to_string(),
                })
                .collect();
            list.sort_by(|a, b| a.name.cmp(&b.name));
            list
        })
        .unwrap_or_default()
}

// ── Commands ────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn read_run_config() -> RunConfig {
    #[cfg(target_os = "windows")]
    { return RunConfig {
        run_command: "pwsh.exe".to_string(),
        run_args_prefix: vec!["-NoLogo".to_string(), "-NoProfile".to_string(), "-Command".to_string()],
    }; }
    #[cfg(not(target_os = "windows"))]
    { return RunConfig {
        run_command: "sh".to_string(),
        run_args_prefix: vec!["-c".to_string()],
    }; }
}

fn read_npm_scripts_blocking(folder: &str) -> NpmScriptsResult {
    let path = Path::new(folder);
    let package_manager = if path.join("pnpm-lock.yaml").exists() { "pnpm" }
        else if path.join("yarn.lock").exists() { "yarn" }
        else { "npm" }.to_string();

    let scripts = std::fs::read_to_string(path.join("package.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .map(|v| parse_npm_scripts(&v))
        .unwrap_or_default();

    NpmScriptsResult { package_manager, scripts }
}

#[tauri::command]
pub async fn read_npm_scripts(folder: String) -> NpmScriptsResult {
    tauri::async_runtime::spawn_blocking(move || read_npm_scripts_blocking(&folder))
        .await
        .unwrap_or_else(|_| NpmScriptsResult { package_manager: "npm".to_string(), scripts: vec![] })
}

#[tauri::command]
pub async fn read_make_targets(folder: String) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut visited = HashSet::new();
        let mut targets = collect_local_makefile_targets(
            &Path::new(&folder).join("Makefile"),
            &mut visited,
        );
        targets.sort();
        targets.dedup();
        targets
    })
    .await
    .unwrap_or_default()
}

fn read_remote_npm_scripts_blocking(host: &str, folder: &str) -> Result<NpmScriptsResult, AppError> {
    let f = remote_path_arg(folder);
    let cmd = format!(
        "pm=npm; [ -f {f}/pnpm-lock.yaml ] && pm=pnpm; [ -f {f}/yarn.lock ] && pm=yarn; echo \"$pm\"; cat {f}/package.json 2>/dev/null || echo '{{}}'"
    );
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut lines = stdout.lines();
    let package_manager = lines.next().unwrap_or("npm").trim().to_string();
    let json_str: String = lines.collect::<Vec<_>>().join("\n");

    let scripts = serde_json::from_str::<serde_json::Value>(&json_str)
        .ok()
        .map(|v| parse_npm_scripts(&v))
        .unwrap_or_default();

    Ok(NpmScriptsResult { package_manager, scripts })
}

#[tauri::command]
pub async fn read_remote_npm_scripts(host: String, folder: String) -> Result<NpmScriptsResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_npm_scripts_blocking(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn read_remote_make_targets_blocking(host: &str, folder: &str) -> Result<Vec<String>, AppError> {
    let output = ssh_exec(host, &format!("cat {}/Makefile 2>/dev/null", remote_path_arg(folder)))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;

    let content = String::from_utf8_lossy(&output.stdout);
    let mut visited = HashSet::new();
    visited.insert(format!("{}/Makefile", folder.trim_end_matches('/')));
    let mut targets = collect_remote_makefile_targets(host, folder, &content, &mut visited);
    targets.sort();
    targets.dedup();
    Ok(targets)
}

#[tauri::command]
pub async fn read_remote_make_targets(host: String, folder: String) -> Result<Vec<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_make_targets_blocking(&host, &folder))
        .await
        .map_err(AppError::io)?
}

// Splits one `git status --porcelain` line into its index (x) column,
// worktree (y) column, and destination path — a rename's " -> " arrow is
// resolved to the path on its right, matching `git status`'s own reporting.
// Shared by `parse_git_status` (collapsed status char) and
// `parse_remote_staged_paths` (index-only staged check), which each read a
// different column of the same two-character prefix.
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

// Whether a git2 status bitset has any change staged to the index — used to
// tell a "staged" file apart from a merely-changed one in the "all" diff
// scope, where both are mixed together.
fn index_staged(s: git2::Status) -> bool {
    use git2::Status as S;
    s.intersects(S::INDEX_NEW | S::INDEX_MODIFIED | S::INDEX_DELETED | S::INDEX_RENAMED | S::INDEX_TYPECHANGE)
}

// A single libgit2 status scan's results — `git_repo_info_blocking`'s dirty
// count, `read_git_status`'s status map, and `read_git_diff_blocking`'s
// per-file `staged` flag all used to run this same scan separately; a repo
// with a large untracked tree paid for the `recurse_untracked_dirs` walk
// twice per diff refresh.
#[derive(Default)]
struct GitStatusScan {
    by_path: std::collections::HashMap<String, (String, bool)>,
    // Count of changed entries as libgit2 itself enumerates them (one per
    // rename, not two) — kept separate from `by_path.len()` because a
    // rename is indexed under *two* keys there (see below), which would
    // otherwise double-count it.
    count: usize,
}

fn git_statuses(folder: &str) -> Result<GitStatusScan, git2::Error> {
    let repo = git2::Repository::discover(folder)?;
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .renames_head_to_index(true)
        .renames_index_to_workdir(true);
    let mut by_path = std::collections::HashMap::new();
    let mut count = 0;
    for entry in repo.statuses(Some(&mut opts))?.iter() {
        let Some(c) = status_char(entry.status()) else { continue };
        count += 1;
        let staged = index_staged(entry.status());
        let value = (c.to_string(), staged);
        // `StatusEntry::path()` resolves to a rename's *old* path (git2 reads
        // `head_to_index`'s `old_file` when present) — but the diff-based
        // FileDiff list this feeds into keys a rename by its *new* path, so
        // without also indexing the new path here, that row's status/staged
        // lookup would silently miss and fall back to a default.
        if let Some(path) = entry.path() {
            by_path.insert(path.to_string(), value.clone());
        }
        if let Some(new_path) = entry.head_to_index().and_then(|d| d.new_file().path()).and_then(|p| p.to_str()) {
            by_path.insert(new_path.to_string(), value);
        }
    }
    Ok(GitStatusScan { by_path, count })
}

// A folder that simply isn't a git repo yet is a legitimate "nothing here"
// result (matching the remote twin, which folds a failed `is-inside-work-tree`
// probe into the same empty response) — only propagated as an `Err` when
// libgit2 actually failed to read a repo it did find (corrupt repo,
// permissions failure), which is what these functions exist to surface.
fn is_repo_not_found(e: &git2::Error) -> bool {
    e.code() == git2::ErrorCode::NotFound
}

fn read_git_status_blocking(folder: &str) -> Result<std::collections::HashMap<String, String>, AppError> {
    match git_statuses(folder) {
        Ok(scan) => Ok(scan.by_path.into_iter().map(|(path, (status, _staged))| (path, status)).collect()),
        Err(e) if is_repo_not_found(&e) => Ok(std::collections::HashMap::new()),
        Err(e) => Err(e.into()),
    }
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
            Some(GitWorktreeInfo { path: raw_path.to_string_lossy().replace('\\', "/"), branch })
        })
        .collect()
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
    Ok(GitRepoInfo { is_repo: true, branch, dirty_count, worktrees })
}

#[tauri::command]
pub async fn read_git_repo_info(folder: String) -> Result<GitRepoInfo, AppError> {
    tauri::async_runtime::spawn_blocking(move || git_repo_info_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

fn read_remote_git_status_inner(host: &str, folder: &str) -> Result<std::collections::HashMap<String, String>, AppError> {
    let output = ssh_exec(host, &format!("git -C {} status --porcelain 2>/dev/null", remote_path_arg(folder)))
        .output()
        .map_err(AppError::io)?;
    Ok(parse_git_status(&output.stdout))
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
// / "TOPLEVEL=" markers (rather than positional lines) keep each line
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
             echo WORKTREES_BEGIN; \
             git -C {f} worktree list --porcelain 2>/dev/null; \
             echo WORKTREES_END; \
             git -C {f} status --porcelain 2>/dev/null; \
         fi"
    );
    format!("bash -c {}", shell_quote(&script))
}

// Parses one `git worktree list --porcelain` record block into the linked
// worktrees, excluding `self_path` (the main worktree the listing always
// includes first) — matching `git_worktrees`'s local self-exclusion. Callers
// pass the remote's own `rev-parse --show-toplevel` resolution of the probed
// folder, not the folder string as stored (see `build_remote_repo_info_command`).
fn parse_remote_worktree_list(text: &str, self_path: &str) -> Vec<GitWorktreeInfo> {
    let folder = self_path.trim_end_matches('/');
    let mut worktrees = Vec::new();
    let mut path: Option<String> = None;
    let mut branch: Option<String> = None;

    let mut flush = |path: &mut Option<String>, branch: &mut Option<String>| {
        if let Some(p) = path.take() {
            if p.trim_end_matches('/') != folder {
                worktrees.push(GitWorktreeInfo { path: p, branch: branch.take() });
            } else {
                *branch = None;
            }
        }
    };

    for line in text.lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            flush(&mut path, &mut branch);
            path = Some(p.to_string());
        } else if let Some(b) = line.strip_prefix("branch ") {
            branch = Some(b.strip_prefix("refs/heads/").unwrap_or(b).to_string());
        }
    }
    flush(&mut path, &mut branch);
    worktrees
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

fn parse_remote_repo_info(text: &str, folder: &str) -> GitRepoInfo {
    let mut lines = text.lines();
    let is_repo = lines.next().map(|l| l == "REPO=true").unwrap_or(false);
    if !is_repo {
        return GitRepoInfo::default();
    }
    let branch = lines
        .next()
        .and_then(|l| l.strip_prefix("BRANCH="))
        .filter(|b| !b.is_empty())
        .map(str::to_string);
    let toplevel = lines
        .next()
        .and_then(|l| l.strip_prefix("TOPLEVEL="))
        .filter(|t| !t.is_empty())
        .map(str::to_string);
    let rest: String = lines.collect::<Vec<_>>().join("\n");
    let (worktrees_text, status_text) = extract_worktrees_section(&rest);
    let worktrees = parse_remote_worktree_list(&worktrees_text, toplevel.as_deref().unwrap_or(folder));
    let dirty_count = parse_git_status(status_text.as_bytes()).len();
    GitRepoInfo { is_repo: true, branch, dirty_count, worktrees }
}

fn read_remote_git_repo_info_inner(host: &str, folder: &str) -> Result<GitRepoInfo, AppError> {
    let output = ssh_exec(host, &build_remote_repo_info_command(folder))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(parse_remote_repo_info(&String::from_utf8_lossy(&output.stdout), folder))
}

#[tauri::command]
pub async fn read_remote_git_repo_info(host: String, folder: String) -> Result<GitRepoInfo, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_repo_info_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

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

fn list_git_branches_blocking(folder: &str) -> Result<Vec<GitBranchInfo>, AppError> {
    match git_branches(folder) {
        Ok(branches) => Ok(branches),
        Err(e) if is_repo_not_found(&e) => Ok(Vec::new()),
        Err(e) => Err(e.into()),
    }
}

#[tauri::command]
pub async fn list_git_branches(folder: String) -> Result<Vec<GitBranchInfo>, AppError> {
    tauri::async_runtime::spawn_blocking(move || list_git_branches_blocking(&folder))
        .await
        .map_err(AppError::io)?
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
        "git -C {f} for-each-ref --format='local%09%(refname:short)%00' refs/heads/ 2>/dev/null; \
         git -C {f} for-each-ref --format='remote%09%(refname:short)%00' refs/remotes/ 2>/dev/null; \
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

fn list_remote_git_branches_inner(host: &str, folder: &str) -> Result<Vec<GitBranchInfo>, AppError> {
    let output = ssh_exec(host, &build_remote_branches_command(folder))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(parse_remote_git_branches(&String::from_utf8_lossy(&output.stdout)))
}

#[tauri::command]
pub async fn list_remote_git_branches(host: String, folder: String) -> Result<Vec<GitBranchInfo>, AppError> {
    tauri::async_runtime::spawn_blocking(move || list_remote_git_branches_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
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
fn checkout_git_branch_blocking(folder: &str, branch: &str) -> Result<(), AppError> {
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
    tauri::async_runtime::spawn_blocking(move || checkout_git_branch_blocking(&folder, &branch))
        .await
        .map_err(AppError::io)?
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

fn checkout_remote_git_branch_inner(host: &str, folder: &str, branch: &str) -> Result<(), AppError> {
    let output = ssh_exec(host, &build_remote_checkout_command(folder, branch))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(())
}

#[tauri::command]
pub async fn checkout_remote_git_branch(host: String, folder: String, branch: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || checkout_remote_git_branch_inner(&host, &folder, &branch))
        .await
        .map_err(AppError::io)?
}

// Creates a worktree at `path` checked out onto `branch` — an existing local
// branch, or (mirroring checkout_git_branch_blocking's DWIM) a newly created
// one off HEAD when no branch by that name exists yet.
fn create_git_worktree_blocking(folder: &str, path: &str, branch: &str) -> Result<(), AppError> {
    let repo = git2::Repository::discover(folder)?;
    // A relative `path` (the form's own placeholder is "../my-worktree")
    // resolves against the repo's own workdir, matching `git -C folder
    // worktree add ../x` — not against this process's own CWD, which
    // `git2`/`Path` would otherwise silently do.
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
    tauri::async_runtime::spawn_blocking(move || create_git_worktree_blocking(&folder, &path, &branch))
        .await
        .map_err(AppError::io)?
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

fn create_remote_git_worktree_inner(host: &str, folder: &str, path: &str, branch: &str) -> Result<(), AppError> {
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
    tauri::async_runtime::spawn_blocking(move || create_remote_git_worktree_inner(&host, &folder, &path, &branch))
        .await
        .map_err(AppError::io)?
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

fn remove_git_worktree_blocking(folder: &str, worktree_path: &str) -> Result<(), AppError> {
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
    tauri::async_runtime::spawn_blocking(move || remove_git_worktree_blocking(&folder, &worktree_path))
        .await
        .map_err(AppError::io)?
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

fn remove_remote_git_worktree_inner(host: &str, folder: &str, worktree_path: &str) -> Result<(), AppError> {
    let output = ssh_exec(host, &build_remote_worktree_remove_command(folder, worktree_path))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(())
}

#[tauri::command]
pub async fn remove_remote_git_worktree(host: String, folder: String, worktree_path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || remove_remote_git_worktree_inner(&host, &folder, &worktree_path))
        .await
        .map_err(AppError::io)?
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommitLogEntry {
    pub hash: String,
    pub author: String,
    pub date: String,
    pub message: String,
}

pub const COMMIT_LOG_PAGE_SIZE: u32 = 50;

// Shared with commands::git_blame, whose remote (porcelain) path has only a
// raw `(seconds, offset_minutes)` pair, not a `git2::Time` to format directly.
pub(crate) fn format_git_time(seconds: i64, offset_minutes: i32) -> String {
    let offset = chrono::FixedOffset::east_opt(offset_minutes * 60)
        .unwrap_or_else(|| chrono::FixedOffset::east_opt(0).unwrap());
    chrono::DateTime::<chrono::Utc>::from_timestamp(seconds, 0)
        .unwrap_or_default()
        .with_timezone(&offset)
        .to_rfc3339()
}

pub(crate) fn format_commit_time(time: git2::Time) -> String {
    format_git_time(time.seconds(), time.offset_minutes())
}

// Walks HEAD's ancestry (first-parent-agnostic, matching plain `git log`) via a
// git2 revwalk, skipping to `page * page_size` and taking `page_size` — the
// revwalk itself streams lazily so a large history is never materialized in
// full just to page through its first few screens.
fn git_commit_log(folder: &str, page: u32, page_size: u32) -> Result<Vec<CommitLogEntry>, git2::Error> {
    let repo = git2::Repository::discover(folder)?;
    let mut revwalk = repo.revwalk()?;
    revwalk.push_head()?;
    let page_size = if page_size == 0 { COMMIT_LOG_PAGE_SIZE } else { page_size } as usize;
    let skip = page as usize * page_size;
    revwalk
        .filter_map(|oid| oid.ok())
        .skip(skip)
        .take(page_size)
        .map(|oid| {
            let commit = repo.find_commit(oid)?;
            let entry = CommitLogEntry {
                hash: commit.id().to_string(),
                author: commit.author().name().unwrap_or_default().to_string(),
                date: format_commit_time(commit.time()),
                message: commit.summary().unwrap_or_default().to_string(),
            };
            Ok(entry)
        })
        .collect()
}

fn read_git_commit_log_blocking(folder: &str, page: u32, page_size: u32) -> Result<Vec<CommitLogEntry>, AppError> {
    match git_commit_log(folder, page, page_size) {
        Ok(entries) => Ok(entries),
        Err(e) if is_repo_not_found(&e) => Ok(Vec::new()),
        Err(e) => Err(e.into()),
    }
}

#[tauri::command]
pub async fn read_git_commit_log(folder: String, page: u32, page_size: u32) -> Result<Vec<CommitLogEntry>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_git_commit_log_blocking(&folder, page, page_size))
        .await
        .map_err(AppError::io)?
}

fn build_remote_commit_log_command(folder: &str, page: u32, page_size: u32) -> String {
    let f = remote_path_arg(folder);
    let page_size = if page_size == 0 { COMMIT_LOG_PAGE_SIZE } else { page_size };
    let skip = page * page_size;
    format!(
        "git -C {f} log --skip={skip} --max-count={page_size} --date=iso-strict \
         --pretty=format:%H{sep}%an{sep}%ad{sep}%s%x1e",
        sep = crate::commands::ssh::GIT_LOG_FIELD_SEP,
    )
}

// Parses `build_remote_commit_log_command`'s output via the shared
// `split_git_log_records` convention (see ssh.rs) — never readable-text
// splitting/regex, since a commit's author or subject can contain arbitrary
// punctuation (including a literal " -- " or comma a regex-based parse might
// mistake for a field boundary) but never these control characters.
pub(crate) fn parse_commit_log_records(text: &str) -> Vec<CommitLogEntry> {
    crate::commands::ssh::split_git_log_records(text, 4)
        .filter_map(|fields| {
            let mut fields = fields.into_iter();
            let hash = fields.next()?.to_string();
            let author = fields.next()?.to_string();
            let date = fields.next()?.to_string();
            let message = fields.next().unwrap_or_default().to_string();
            Some(CommitLogEntry { hash, author, date, message })
        })
        .collect()
}

fn read_remote_git_commit_log_inner(
    host: &str,
    folder: &str,
    page: u32,
    page_size: u32,
) -> Result<Vec<CommitLogEntry>, AppError> {
    let output = ssh_exec(host, &build_remote_commit_log_command(folder, page, page_size))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(parse_commit_log_records(&String::from_utf8_lossy(&output.stdout)))
}

#[tauri::command]
pub async fn read_remote_git_commit_log(
    host: String,
    folder: String,
    page: u32,
    page_size: u32,
) -> Result<Vec<CommitLogEntry>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_commit_log_inner(&host, &folder, page, page_size))
        .await
        .map_err(AppError::io)?
}

// Maps a per-file diff delta's own change kind (as opposed to `status_char`,
// which reads working-tree/index status) to the same porcelain-style letters
// the frontend's `GitStatusChip` already renders for every other diff.
fn delta_status_char(status: git2::Delta) -> &'static str {
    use git2::Delta as D;
    match status {
        D::Added | D::Untracked => "A",
        D::Deleted => "D",
        D::Renamed => "R",
        D::Typechange => "T",
        D::Copied => "C",
        D::Conflicted => "U",
        _ => "M",
    }
}

// A root commit (no parents) diffs against the empty tree; any other commit
// diffs against its first parent (matching `git show`'s default single-parent
// behavior, and `--first-parent` for a merge commit). Distinguishing
// `parent_count() == 0` from a parent/tree lookup failure matters on a
// shallow clone, where a boundary commit's parent object is absent but the
// commit is *not* a root commit — that case bails out to an empty diff rather
// than being silently mistaken for one, which would otherwise render every
// file in the repo as newly added.
fn read_git_commit_diff_blocking(folder: &str, hash: &str) -> Vec<FileDiff> {
    let Ok(repo) = git2::Repository::discover(folder) else { return vec![] };
    let Ok(oid) = git2::Oid::from_str(hash) else { return vec![] };
    let Ok(commit) = repo.find_commit(oid) else { return vec![] };
    let Ok(tree) = commit.tree() else { return vec![] };
    let parent_tree = if commit.parent_count() == 0 {
        None
    } else {
        let Ok(parent) = commit.parent(0) else { return vec![] };
        let Ok(parent_tree) = parent.tree() else { return vec![] };
        Some(parent_tree)
    };
    let Ok(diff) = repo.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), None) else { return vec![] };
    diff_to_file_diffs(&diff, |delta, _path| delta_status_char(delta.status()).to_string())
}

#[tauri::command]
pub async fn read_git_commit_diff(folder: String, hash: String) -> Vec<FileDiff> {
    tauri::async_runtime::spawn_blocking(move || read_git_commit_diff_blocking(&folder, &hash))
        .await
        .unwrap_or_default()
}

// `-m --first-parent` matches the local git2 path's `commit.parent(0)`: without
// it, plain `git show` prints no diff at all for a merge commit, so a merge
// commit would show content locally but "No changes" remotely.
fn build_remote_commit_diff_command(folder: &str, hash: &str) -> String {
    format!(
        "git -C {} show --no-color -U3 --format= -m --first-parent --end-of-options {}",
        remote_path_arg(folder),
        shell_quote(hash),
    )
}

fn remote_commit_diff_text(host: &str, folder: &str, hash: &str) -> Result<String, AppError> {
    let output = ssh_exec(host, &build_remote_commit_diff_command(folder, hash)).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn read_remote_git_commit_diff_inner(host: &str, folder: &str, hash: &str) -> Result<Vec<FileDiff>, AppError> {
    let diff_text = remote_commit_diff_text(host, folder, hash)?;
    Ok(parse_git_diff_text(&diff_text))
}

#[tauri::command]
pub async fn read_remote_git_commit_diff(host: String, folder: String, hash: String) -> Result<Vec<FileDiff>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_commit_diff_inner(&host, &folder, &hash))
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

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub origin: char,
    pub content: String,
    pub old_lineno: Option<u32>,
    pub new_lineno: Option<u32>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub header: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub status: String,
    pub hunks: Vec<DiffHunk>,
    pub staged: bool,
}

// Parses `git diff --no-color -U3` unified-diff text into the same FileDiff
// shape the local git2 path produces, so the frontend is diff-source-agnostic.
// Only the line-count parts of the `@@ -a,b +c,d @@` header are needed to
// track old/new line numbers as we walk the hunk body.
fn parse_hunk_header_start(header: &str) -> (u32, u32) {
    let inner = header.trim_start_matches("@@ ").split(" @@").next().unwrap_or("");
    let mut old_start = 1u32;
    let mut new_start = 1u32;
    for part in inner.split_whitespace() {
        let digits = part.trim_start_matches(['-', '+']);
        let start = digits.split(',').next().unwrap_or("1").parse::<u32>().unwrap_or(1);
        if part.starts_with('-') {
            old_start = start;
        } else if part.starts_with('+') {
            new_start = start;
        }
    }
    (old_start, new_start)
}

pub fn parse_git_diff_text(text: &str) -> Vec<FileDiff> {
    let mut files: Vec<FileDiff> = Vec::new();
    let mut current: Option<FileDiff> = None;
    let mut old_lineno = 0u32;
    let mut new_lineno = 0u32;

    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("diff --git a/") {
            if let Some(f) = current.take() {
                files.push(f);
            }
            let path = rest.split(" b/").last().unwrap_or(rest).to_string();
            current = Some(FileDiff { path, status: "M".to_string(), hunks: vec![], staged: false });
        } else if let Some(f) = current.as_mut() {
            if line.starts_with("new file mode") {
                f.status = "A".to_string();
            } else if line.starts_with("deleted file mode") {
                f.status = "D".to_string();
            } else if let Some(rest) = line.strip_prefix("rename to ") {
                f.status = "R".to_string();
                f.path = rest.to_string();
            } else if let Some(header) = line.strip_prefix("@@ ") {
                let full_header = format!("@@ {}", header);
                let (os, ns) = parse_hunk_header_start(&full_header);
                old_lineno = os;
                new_lineno = ns;
                f.hunks.push(DiffHunk { header: full_header, lines: vec![] });
            } else if let Some(hunk) = f.hunks.last_mut() {
                if let Some(content) = line.strip_prefix('+') {
                    hunk.lines.push(DiffLine {
                        origin: '+',
                        content: content.to_string(),
                        old_lineno: None,
                        new_lineno: Some(new_lineno),
                    });
                    new_lineno += 1;
                } else if let Some(content) = line.strip_prefix('-') {
                    hunk.lines.push(DiffLine {
                        origin: '-',
                        content: content.to_string(),
                        old_lineno: Some(old_lineno),
                        new_lineno: None,
                    });
                    old_lineno += 1;
                } else if let Some(content) = line.strip_prefix(' ') {
                    hunk.lines.push(DiffLine {
                        origin: ' ',
                        content: content.to_string(),
                        old_lineno: Some(old_lineno),
                        new_lineno: Some(new_lineno),
                    });
                    old_lineno += 1;
                    new_lineno += 1;
                }
            }
        }
    }
    if let Some(f) = current.take() {
        files.push(f);
    }
    files
}

fn diff_to_file_diffs(diff: &git2::Diff, status_for: impl Fn(&git2::DiffDelta, &str) -> String) -> Vec<FileDiff> {
    use std::cell::RefCell;
    let files: RefCell<Vec<FileDiff>> = RefCell::new(Vec::new());

    let _ = diff.foreach(
        &mut |delta, _progress| {
            let path = delta
                .new_file()
                .path()
                .or_else(|| delta.old_file().path())
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            let status = status_for(&delta, &path);
            files.borrow_mut().push(FileDiff { path, status, hunks: vec![], staged: false });
            true
        },
        None,
        Some(&mut |_delta, hunk| {
            let header = String::from_utf8_lossy(hunk.header()).trim_end().to_string();
            files.borrow_mut().last_mut().unwrap().hunks.push(DiffHunk { header, lines: vec![] });
            true
        }),
        Some(&mut |_delta, _hunk, line| {
            let origin = line.origin();
            if !matches!(origin, ' ' | '+' | '-') {
                return true;
            }
            let content = String::from_utf8_lossy(line.content()).trim_end_matches('\n').to_string();
            files.borrow_mut().last_mut().unwrap().hunks.last_mut().unwrap().lines.push(DiffLine {
                origin,
                content,
                old_lineno: line.old_lineno(),
                new_lineno: line.new_lineno(),
            });
            true
        }),
    );

    files.into_inner()
}

// HEAD's tree, or `None` on an unborn branch (no commits yet) — every diff
// function below treats `None` as an empty tree, so a fresh repo's staged
// files still show up as additions.
fn head_tree(repo: &git2::Repository) -> Option<git2::Tree<'_>> {
    repo.head().ok()?.peel_to_tree().ok()
}

fn read_git_diff_blocking(folder: &str, scope: &str) -> Vec<FileDiff> {
    let Ok(repo) = git2::Repository::discover(folder) else { return vec![] };
    let statuses = git_statuses(folder).unwrap_or_default().by_path;
    let tree = head_tree(&repo);
    let mut opts = git2::DiffOptions::new();
    // include_untracked alone lists new files with no hunks; show_untracked_content
    // is required to get their line content into the diff (git2 0.20 DiffOptions).
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .show_untracked_content(true);

    let diff = match scope {
        "staged" => repo.diff_tree_to_index(tree.as_ref(), None, Some(&mut opts)),
        "unstaged" => repo.diff_index_to_workdir(None, Some(&mut opts)),
        _ => repo.diff_tree_to_workdir_with_index(tree.as_ref(), Some(&mut opts)),
    };
    let Ok(mut diff) = diff else { return vec![] };
    if scope != "staged" && scope != "unstaged" {
        // `statuses` (below) always collapses a staged rename into one entry
        // via `renames_head_to_index` — without also detecting renames here,
        // this diff would instead carry the rename as two unmatched rows (a
        // deletion at the old path, an addition at the new one), and the old
        // path's row would silently fall out of `statuses` and its `staged`
        // flag, since `statuses` never emits an entry for it.
        let mut find_opts = git2::DiffFindOptions::new();
        find_opts.renames(true);
        let _ = diff.find_similar(Some(&mut find_opts));
    }
    let mut files = diff_to_file_diffs(&diff, |_delta, path| {
        statuses.get(path).map(|(c, _)| c.clone()).unwrap_or_else(|| "M".to_string())
    });
    match scope {
        "staged" => files.iter_mut().for_each(|f| f.staged = true),
        "unstaged" => {}
        _ => files.iter_mut().for_each(|f| f.staged = statuses.get(&f.path).is_some_and(|(_, staged)| *staged)),
    }
    files
}

#[tauri::command]
pub async fn read_git_diff(folder: String, scope: Option<String>) -> Result<Vec<FileDiff>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_git_diff_blocking(&folder, scope.as_deref().unwrap_or("all")))
        .await
        .map_err(AppError::io)
}

// The empty tree's well-known, repo-independent SHA (`git hash-object -t tree
// /dev/null`) — used as the diff base on an unborn branch, where naming `HEAD`
// directly fails with "ambiguous argument 'HEAD'".
const EMPTY_TREE_SHA: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

// Builds the remote `git diff` invocation for a scope. "all" resolves HEAD on
// the remote shell itself (falling back to the empty tree on an unborn
// branch) so the diff base always names a valid tree-ish; `--cached` already
// handles an unborn branch correctly on its own.
fn build_remote_diff_command(folder: &str, scope: &str) -> String {
    let safe = remote_path_arg(folder);
    match scope {
        "staged" => format!("git -C {safe} diff --cached --no-color -U3 -- ."),
        "unstaged" => format!("git -C {safe} diff --no-color -U3 -- ."),
        _ => format!(
            "ref=$(git -C {safe} rev-parse -q --verify HEAD || echo {EMPTY_TREE_SHA}); \
             git -C {safe} diff \"$ref\" --no-color -U3 -- ."
        ),
    }
}

fn remote_diff_text(host: &str, folder: &str, scope: &str) -> Result<String, AppError> {
    let output = ssh_exec(host, &build_remote_diff_command(folder, scope))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

// Untracked files never show up in `git diff` — list them separately and
// base64-encode each one's content, matching the local git2 path (which folds
// untracked files into the same diff via include_untracked). Base64's
// alphabet excludes `_`, so the encoded body can never collide with the
// `===ATELIER_FILE===`/`===ATELIER_END===` markers even if the source file
// contains that exact text. Each file is capped at 256 KiB to keep a stray
// build artifact from blocking the panel.
const UNTRACKED_FILE_CAP_BYTES: u32 = 256 * 1024;

// Builds the untracked-files listing script, run under an explicit `bash -c`
// (rather than whatever the remote's login shell happens to be) because the
// loop needs bash's `read -d ''`; `set -o pipefail` makes a failing `git
// ls-files` fail the whole pipeline instead of being masked by the trailing
// `while` loop's own (always-zero) exit status. `base64 | tr -d '\n'` avoids
// GNU coreutils' `-w0`, which BSD/macOS `base64` doesn't support.
fn build_remote_untracked_command(folder: &str) -> String {
    let safe = remote_path_arg(folder);
    let script = format!(
        "set -o pipefail; \
         git -C {safe} ls-files -z --others --exclude-standard | \
         while IFS= read -r -d '' f; do \
             printf '===ATELIER_FILE===\\n%s\\n' \"$f\"; \
             head -c {cap} -- {safe}/\"$f\" | base64 | tr -d '\\n'; \
             printf '\\n===ATELIER_END===\\n'; \
         done",
        cap = UNTRACKED_FILE_CAP_BYTES,
    );
    format!("bash -c {}", shell_quote(&script))
}

fn remote_untracked_files(host: &str, folder: &str) -> Result<Vec<FileDiff>, AppError> {
    let output = ssh_exec(host, &build_remote_untracked_command(folder)).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    let text = String::from_utf8_lossy(&output.stdout);
    Ok(parse_untracked_blocks(&text))
}

// Parses the `===ATELIER_FILE===\n<path>\n<base64 content>\n===ATELIER_END===`
// blocks produced by `remote_untracked_files`, turning each into an
// all-additions FileDiff — matching how the local git2 path represents
// untracked content.
fn parse_untracked_blocks(text: &str) -> Vec<FileDiff> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    let mut files = Vec::new();
    let mut parts = text.split("===ATELIER_FILE===\n");
    parts.next();
    for part in parts {
        let Some((body, _)) = part.split_once("\n===ATELIER_END===") else { continue };
        let Some((path, encoded)) = body.split_once('\n') else { continue };
        let decoded = STANDARD.decode(encoded.trim()).unwrap_or_default();
        let content = String::from_utf8_lossy(&decoded);
        let content = content.strip_suffix('\n').unwrap_or(&content);
        let lines: Vec<DiffLine> = content
            .lines()
            .enumerate()
            .map(|(i, l)| DiffLine {
                origin: '+',
                content: l.to_string(),
                old_lineno: None,
                new_lineno: Some((i + 1) as u32),
            })
            .collect();
        let hunks = if lines.is_empty() {
            vec![]
        } else {
            vec![DiffHunk { header: format!("@@ -0,0 +1,{} @@", lines.len()), lines }]
        };
        files.push(FileDiff { path: path.to_string(), status: "?".to_string(), hunks, staged: false });
    }
    files
}

// Porcelain's index (first) column, matching parse_git_status's `x` — staged
// if it's neither blank (no index change) nor `?` (untracked).
fn parse_remote_staged_paths(output: &[u8]) -> HashSet<String> {
    String::from_utf8_lossy(output)
        .lines()
        .filter_map(parse_porcelain_line)
        .filter(|(x, _, _)| *x != ' ' && *x != '?')
        .map(|(_, _, path)| path)
        .collect()
}

// Marks where the "all"-scope combined command's porcelain status output
// starts, after the diff text — chosen to match `parse_untracked_blocks`'s
// existing marker style below.
const ATELIER_STATUS_MARKER: &str = "===ATELIER_STATUS===";

// The "all" scope needs both the diff text and which of its paths are staged
// (`git diff`'s tree-to-workdir comparison doesn't distinguish index from
// worktree changes) — bundled into one remote shell round trip rather than
// two, since `WorkspacePanel` polls this on a timer for a remote workspace.
fn build_remote_diff_and_status_command(folder: &str) -> String {
    let safe = remote_path_arg(folder);
    let diff_cmd = build_remote_diff_command(folder, "all");
    let script = format!("{diff_cmd}; printf '\\n{ATELIER_STATUS_MARKER}\\n'; git -C {safe} status --porcelain");
    format!("bash -c {}", shell_quote(&script))
}

fn remote_diff_and_staged_paths(host: &str, folder: &str) -> Result<(String, HashSet<String>), AppError> {
    let output = ssh_exec(host, &build_remote_diff_and_status_command(folder)).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    let text = String::from_utf8_lossy(&output.stdout);
    let (diff_text, status_text) = text.split_once(&format!("{ATELIER_STATUS_MARKER}\n")).unwrap_or((&text, ""));
    Ok((diff_text.to_string(), parse_remote_staged_paths(status_text.as_bytes())))
}

fn read_remote_git_diff_inner(host: &str, folder: &str, scope: &str) -> Result<Vec<FileDiff>, AppError> {
    let (diff_text, staged_paths) = if scope == "all" {
        remote_diff_and_staged_paths(host, folder)?
    } else {
        (remote_diff_text(host, folder, scope)?, HashSet::new())
    };
    let mut files = parse_git_diff_text(&diff_text);
    // Degrade rather than fail outright: an untracked-listing error (e.g. no
    // `bash` on the remote) shouldn't wipe out the tracked diff that already
    // fetched successfully above.
    if scope != "staged" {
        files.extend(remote_untracked_files(host, folder).unwrap_or_default());
    }
    match scope {
        "staged" => files.iter_mut().for_each(|f| f.staged = true),
        "unstaged" => {}
        _ => files.iter_mut().for_each(|f| f.staged = staged_paths.contains(&f.path)),
    }
    Ok(files)
}

#[tauri::command]
pub async fn read_remote_git_diff(host: String, folder: String, scope: Option<String>) -> Result<Vec<FileDiff>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        read_remote_git_diff_inner(&host, &folder, scope.as_deref().unwrap_or("all"))
    })
    .await
    .map_err(AppError::io)?
}

// Stages `path` (relative to the repo root) as `git add` would: an existing
// working-tree file is added, a locally-deleted-but-still-tracked one is
// removed from the index — `Index::add_path` errors on a missing file, so the
// two cases can't share one call.
fn stage_git_file_blocking(folder: &str, path: &str) -> Result<(), AppError> {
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

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitStashInfo {
    pub index: usize,
    pub message: String,
}

// `Repository::stash_foreach` visits stashes newest-first (index 0 = most
// recent), matching `git stash list`'s own ordering — callers can address a
// stash by that index the same way `stash@{N}` does on the CLI.
fn list_git_stashes_blocking(folder: &str) -> Vec<GitStashInfo> {
    let Ok(mut repo) = git2::Repository::discover(folder) else { return Vec::new() };
    let mut stashes = Vec::new();
    let _ = repo.stash_foreach(|index, message, _oid| {
        stashes.push(GitStashInfo { index, message: message.to_string() });
        true
    });
    stashes
}

#[tauri::command]
pub async fn list_git_stashes(folder: String) -> Vec<GitStashInfo> {
    tauri::async_runtime::spawn_blocking(move || list_git_stashes_blocking(&folder))
        .await
        .unwrap_or_default()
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
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(parse_remote_git_stashes(&String::from_utf8_lossy(&output.stdout)))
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

pub(crate) fn index_has_conflicts(repo: &git2::Repository) -> bool {
    repo.index().and_then(|index| index.conflicts().map(|c| c.count() > 0)).unwrap_or(false)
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

fn git_sync_status_blocking(folder: &str) -> GitSyncStatus {
    let Ok(repo) = git2::Repository::discover(folder) else { return GitSyncStatus::default() };
    let Ok(head) = repo.head() else { return GitSyncStatus::default() };
    let Some(branch_name) = head.shorthand() else { return GitSyncStatus::default() };
    let Ok(branch) = repo.find_branch(branch_name, git2::BranchType::Local) else { return GitSyncStatus::default() };
    let Ok(upstream) = branch.upstream() else { return GitSyncStatus::default() };
    let (Some(local_oid), Some(upstream_oid)) = (head.target(), upstream.get().target()) else {
        return GitSyncStatus::default();
    };
    let Ok((ahead, behind)) = repo.graph_ahead_behind(local_oid, upstream_oid) else {
        return GitSyncStatus::default();
    };
    GitSyncStatus { has_upstream: true, ahead, behind }
}

#[tauri::command]
pub async fn read_git_sync_status(folder: String) -> GitSyncStatus {
    tauri::async_runtime::spawn_blocking(move || git_sync_status_blocking(&folder))
        .await
        .unwrap_or_default()
}

// `rev-list --left-right --count @{u}...HEAD` prints "<behind>\t<ahead>": the
// left side counts commits only on the upstream (what a pull would bring in),
// the right side counts commits only on HEAD (what a push would send). An
// empty line (no upstream configured for the current branch) reports no
// sync status rather than an error, per the "skip the count" acceptance
// criterion.
fn build_remote_sync_status_command(folder: &str) -> String {
    let f = remote_path_arg(folder);
    let script = format!(
        "upstream=$(git -C {f} rev-parse --abbrev-ref --symbolic-full-name @{{u}} 2>/dev/null); \
         if [ -n \"$upstream\" ]; then \
             git -C {f} rev-list --left-right --count @{{u}}...HEAD 2>/dev/null; \
         fi"
    );
    format!("bash -c {}", shell_quote(&script))
}

fn parse_remote_sync_status(output: &str) -> GitSyncStatus {
    let line = output.trim();
    if line.is_empty() {
        return GitSyncStatus::default();
    }
    let mut parts = line.split_whitespace();
    let (Some(behind), Some(ahead)) =
        (parts.next().and_then(|s| s.parse().ok()), parts.next().and_then(|s| s.parse().ok()))
    else {
        return GitSyncStatus::default();
    };
    GitSyncStatus { has_upstream: true, ahead, behind }
}

fn read_remote_git_sync_status_inner(host: &str, folder: &str) -> Result<GitSyncStatus, AppError> {
    let output = ssh_exec(host, &build_remote_sync_status_command(folder)).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(parse_remote_sync_status(&String::from_utf8_lossy(&output.stdout)))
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
    use git2::Status as S;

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
    fn makefile_targets_picks_real_targets_only() {
        let mk = "\
build: deps
\tgo build
test:
\tgo test
.PHONY: build test
%.o: %.c
\tcc -c
VAR = value
include other.mk
# comment: not a target
";
        assert_eq!(parse_makefile_targets(mk), vec!["build", "test"]);
    }

    #[test]
    fn makefile_targets_skips_indented_and_multiword() {
        // Recipe lines (tab/space-indented) and pattern/var lines are not targets.
        let mk = "  indented: x\nall foo: bar\ndeploy:\n";
        assert_eq!(parse_makefile_targets(mk), vec!["deploy"]);
    }

    #[test]
    fn include_paths_handles_all_directives_and_skips_dynamic() {
        let mk = "\
include a.mk b.mk
-include opt.mk
sinclude s.mk
include $(GEN).mk
include glob*.mk
";
        assert_eq!(
            parse_include_paths(mk),
            vec!["a.mk", "b.mk", "opt.mk", "s.mk"]
        );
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
    fn diff_text_parses_single_hunk_modified_file() {
        let text = "\
diff --git a/src/a.rs b/src/a.rs
index 1234567..89abcde 100644
--- a/src/a.rs
+++ b/src/a.rs
@@ -1,3 +1,4 @@
 fn main() {
-    old_line();
+    new_line();
+    another_line();
";
        let diffs = parse_git_diff_text(text);
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "src/a.rs");
        assert_eq!(diffs[0].status, "M");
        assert_eq!(diffs[0].hunks.len(), 1);
        let hunk = &diffs[0].hunks[0];
        assert_eq!(hunk.header, "@@ -1,3 +1,4 @@");
        assert_eq!(hunk.lines.len(), 4);
        assert_eq!(hunk.lines[0].origin, ' ');
        assert_eq!(hunk.lines[0].content, "fn main() {");
        assert_eq!(hunk.lines[0].old_lineno, Some(1));
        assert_eq!(hunk.lines[0].new_lineno, Some(1));
        assert_eq!(hunk.lines[1].origin, '-');
        assert_eq!(hunk.lines[1].content, "    old_line();");
        assert_eq!(hunk.lines[1].old_lineno, Some(2));
        assert_eq!(hunk.lines[1].new_lineno, None);
        assert_eq!(hunk.lines[2].origin, '+');
        assert_eq!(hunk.lines[2].content, "    new_line();");
        assert_eq!(hunk.lines[2].old_lineno, None);
        assert_eq!(hunk.lines[2].new_lineno, Some(2));
        assert_eq!(hunk.lines[3].origin, '+');
        assert_eq!(hunk.lines[3].content, "    another_line();");
        assert_eq!(hunk.lines[3].old_lineno, None);
        assert_eq!(hunk.lines[3].new_lineno, Some(3));
    }

    #[test]
    fn diff_text_parses_multiple_hunks_in_one_file() {
        let text = "\
diff --git a/src/b.rs b/src/b.rs
index 1111111..2222222 100644
--- a/src/b.rs
+++ b/src/b.rs
@@ -1,2 +1,2 @@
-first
+First
@@ -10,2 +10,2 @@
-last
+Last
";
        let diffs = parse_git_diff_text(text);
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].hunks.len(), 2);
        assert_eq!(diffs[0].hunks[0].header, "@@ -1,2 +1,2 @@");
        assert_eq!(diffs[0].hunks[1].header, "@@ -10,2 +10,2 @@");
    }

    #[test]
    fn diff_text_parses_multiple_files() {
        let text = "\
diff --git a/a.txt b/a.txt
index 1111111..2222222 100644
--- a/a.txt
+++ b/a.txt
@@ -1 +1 @@
-old
+new
diff --git a/b.txt b/b.txt
index 3333333..4444444 100644
--- a/b.txt
+++ b/b.txt
@@ -1 +1 @@
-x
+y
";
        let diffs = parse_git_diff_text(text);
        assert_eq!(diffs.len(), 2);
        assert_eq!(diffs[0].path, "a.txt");
        assert_eq!(diffs[1].path, "b.txt");
    }

    #[test]
    fn diff_text_marks_new_file_as_added() {
        let text = "\
diff --git a/new.txt b/new.txt
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/new.txt
@@ -0,0 +1,2 @@
+line one
+line two
";
        let diffs = parse_git_diff_text(text);
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "new.txt");
        assert_eq!(diffs[0].status, "A");
        assert_eq!(diffs[0].hunks[0].lines.len(), 2);
    }

    #[test]
    fn diff_text_marks_deleted_file_as_deleted() {
        let text = "\
diff --git a/gone.txt b/gone.txt
deleted file mode 100644
index 1111111..0000000
--- a/gone.txt
+++ /dev/null
@@ -1,2 +0,0 @@
-line one
-line two
";
        let diffs = parse_git_diff_text(text);
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "gone.txt");
        assert_eq!(diffs[0].status, "D");
    }

    #[test]
    fn diff_text_parses_renamed_file() {
        let text = "\
diff --git a/old_name.txt b/new_name.txt
similarity index 100%
rename from old_name.txt
rename to new_name.txt
";
        let diffs = parse_git_diff_text(text);
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "new_name.txt");
        assert_eq!(diffs[0].status, "R");
        assert_eq!(diffs[0].hunks.len(), 0);
    }

    #[test]
    fn diff_text_empty_input_yields_no_files() {
        assert!(parse_git_diff_text("").is_empty());
    }

    #[test]
    fn npm_scripts_sorted_and_defaults_non_string_to_empty() {
        let v = serde_json::json!({ "scripts": { "test": "vitest", "build": "vite build", "weird": 3 } });
        let scripts = parse_npm_scripts(&v);
        let names: Vec<&str> = scripts.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["build", "test", "weird"]);
        assert_eq!(scripts[2].command, "");
    }

    #[test]
    fn npm_scripts_absent_yields_empty() {
        assert!(parse_npm_scripts(&serde_json::json!({})).is_empty());
    }

    fn diff_test_repo(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atelier-diff-test-{}-{}-{:?}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let repo = git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join("tracked.txt"), "line one\nline two\n").unwrap();
        {
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("tracked.txt")).unwrap();
            let tree_id = index.write_tree().unwrap();
            index.write().unwrap();
            let tree = repo.find_tree(tree_id).unwrap();
            let sig = git2::Signature::now("Test", "test@example.com").unwrap();
            repo.commit(Some("HEAD"), &sig, &sig, "initial", &tree, &[]).unwrap();
        }
        dir
    }

    // `repo.signature()` reads `user.name`/`user.email` from git config, which a
    // CI runner's global config may not have set — pin it on the repo itself so
    // commit tests don't depend on the host's config.
    fn set_test_identity(dir: &std::path::Path) {
        let repo = git2::Repository::open(dir).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "Test").unwrap();
        config.set_str("user.email", "test@example.com").unwrap();
    }

    #[test]
    fn local_git_diff_reports_modified_file_hunk() {
        let dir = diff_test_repo("modified");
        std::fs::write(dir.join("tracked.txt"), "line ONE\nline two\n").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "tracked.txt");
        assert_eq!(diffs[0].status, "M");
        assert_eq!(diffs[0].hunks.len(), 1);
        assert!(diffs[0].hunks[0].lines.iter().any(|l| l.origin == '-' && l.content == "line one"));
        assert!(diffs[0].hunks[0].lines.iter().any(|l| l.origin == '+' && l.content == "line ONE"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_git_diff_reports_untracked_file_as_added() {
        let dir = diff_test_repo("untracked");
        std::fs::write(dir.join("new_file.txt"), "brand new\n").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        let new_file = diffs.iter().find(|f| f.path == "new_file.txt").unwrap();
        assert_eq!(new_file.status, "?");
        assert!(new_file.hunks[0].lines.iter().any(|l| l.origin == '+' && l.content == "brand new"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_git_diff_on_clean_repo_yields_no_files() {
        let dir = diff_test_repo("clean");
        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        assert!(diffs.is_empty());
        std::fs::remove_dir_all(&dir).ok();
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
    fn remote_workspace_files_inner_returns_err_for_unreachable_host() {
        // Only covers the error path: an unreachable SSH host yields Err.
        // SSH command construction is not asserted here.
        let result = read_remote_workspace_files_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn remote_git_diff_inner_returns_err_for_unreachable_host() {
        // Only covers the error path: an unreachable SSH host yields Err.
        // SSH command construction is not asserted here.
        let result = read_remote_git_diff_inner("nonexistent-host-for-test", "/tmp", "all");
        assert!(result.is_err());
    }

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
    fn read_git_diff_all_scope_marks_staged_and_unstaged_files() {
        let dir = diff_test_repo("all-scope-staged-flag");
        std::fs::write(dir.join("tracked.txt"), "staged change\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();
        std::fs::write(dir.join("untracked.txt"), "not staged\n").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        let staged_entry = diffs.iter().find(|f| f.path == "tracked.txt").unwrap();
        assert!(staged_entry.staged);
        let unstaged_entry = diffs.iter().find(|f| f.path == "untracked.txt").unwrap();
        assert!(!unstaged_entry.staged);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn read_git_diff_staged_scope_marks_every_file_staged() {
        let dir = diff_test_repo("staged-scope-flag");
        std::fs::write(dir.join("tracked.txt"), "staged change\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "staged");
        assert!(diffs.iter().all(|f| f.staged));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn read_git_diff_all_scope_collapses_a_staged_rename_into_one_correctly_staged_row() {
        // Without rename detection on the "all" diff, a staged rename would
        // otherwise show up as two rows (old path deleted, new path added)
        // that disagree with the rename-collapsing status scan — leaving the
        // old path's row stuck showing an inert "Stage" toggle.
        let dir = diff_test_repo("all-scope-staged-rename");
        std::fs::rename(dir.join("tracked.txt"), dir.join("renamed.txt")).unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "renamed.txt").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        assert!(!diffs.iter().any(|f| f.path == "tracked.txt"));
        let entry = diffs.iter().find(|f| f.path == "renamed.txt").unwrap();
        assert_eq!(entry.status, "R");
        assert!(entry.staged);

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
    fn remote_parse_staged_paths_excludes_untracked_and_unmodified() {
        let out = b" M src/a.rs\nA  src/b.rs\n?? new.txt\nR  old.txt -> renamed.txt\n";
        let staged = parse_remote_staged_paths(out);
        assert!(!staged.contains("src/a.rs"));
        assert!(staged.contains("src/b.rs"));
        assert!(!staged.contains("new.txt"));
        assert!(staged.contains("renamed.txt"));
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

    #[test]
    fn create_git_stash_moves_changes_into_a_stash_entry() {
        let dir = diff_test_repo("stash-create");
        set_test_identity(&dir);
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();

        create_git_stash_blocking(dir.to_str().unwrap(), Some("wip work")).unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        assert!(diffs.is_empty());
        let stashes = list_git_stashes_blocking(dir.to_str().unwrap());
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

        let stashes = list_git_stashes_blocking(dir.to_str().unwrap());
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
        assert!(list_git_stashes_blocking(dir.to_str().unwrap()).is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_git_stash_restores_changes_to_the_working_tree() {
        let dir = diff_test_repo("stash-apply");
        set_test_identity(&dir);
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        create_git_stash_blocking(dir.to_str().unwrap(), None).unwrap();
        assert!(read_git_diff_blocking(dir.to_str().unwrap(), "all").is_empty());

        apply_git_stash_blocking(dir.to_str().unwrap(), 0).unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "tracked.txt");
        // Apply, unlike pop, leaves the stash entry in place for an explicit drop.
        assert_eq!(list_git_stashes_blocking(dir.to_str().unwrap()).len(), 1);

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
        assert_eq!(list_git_stashes_blocking(dir.to_str().unwrap()).len(), 1);

        drop_git_stash_blocking(dir.to_str().unwrap(), 0).unwrap();

        assert!(list_git_stashes_blocking(dir.to_str().unwrap()).is_empty());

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
    fn parse_porcelain_line_splits_index_worktree_and_path() {
        assert_eq!(parse_porcelain_line(" M src/a.rs"), Some((' ', 'M', "src/a.rs".to_string())));
        assert_eq!(parse_porcelain_line("A  src/b.rs"), Some(('A', ' ', "src/b.rs".to_string())));
        assert_eq!(parse_porcelain_line("R  old.txt -> renamed.txt"), Some(('R', ' ', "renamed.txt".to_string())));
        assert_eq!(parse_porcelain_line("xx"), None);
    }

    #[test]
    fn build_remote_diff_and_status_command_embeds_the_all_scope_diff_and_appends_a_status_marker() {
        let cmd = build_remote_diff_and_status_command("/repo");
        assert!(cmd.contains("rev-parse -q --verify HEAD"));
        assert!(cmd.contains(ATELIER_STATUS_MARKER));
        assert!(cmd.contains("status --porcelain"));
    }

    #[test]
    fn remote_diff_and_staged_paths_returns_err_for_unreachable_host() {
        let result = remote_diff_and_staged_paths("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn local_git_diff_reports_multiple_files_each_with_multiple_hunks() {
        let dir = diff_test_repo("multi");
        let long = (1..=40).map(|n| format!("line {n}\n")).collect::<String>();
        std::fs::write(dir.join("a.txt"), &long).unwrap();
        std::fs::write(dir.join("b.txt"), &long).unwrap();
        {
            let repo = git2::Repository::open(&dir).unwrap();
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("a.txt")).unwrap();
            index.add_path(Path::new("b.txt")).unwrap();
            let tree_id = index.write_tree().unwrap();
            index.write().unwrap();
            let tree = repo.find_tree(tree_id).unwrap();
            let sig = git2::Signature::now("Test", "test@example.com").unwrap();
            let parent = repo.head().unwrap().peel_to_commit().unwrap();
            repo.commit(Some("HEAD"), &sig, &sig, "add long files", &tree, &[&parent]).unwrap();
        }

        let mut edited: Vec<String> = long.lines().map(|l| format!("{l}\n")).collect();
        edited[1] = "line TWO\n".to_string();
        edited[38] = "line THIRTYNINE\n".to_string();
        let edited: String = edited.concat();
        std::fs::write(dir.join("a.txt"), &edited).unwrap();
        std::fs::write(dir.join("b.txt"), &edited).unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        assert_eq!(diffs.len(), 2);
        for f in &diffs {
            assert!(f.hunks.len() >= 2, "{} had {} hunks", f.path, f.hunks.len());
        }

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_git_diff_on_non_git_folder_yields_no_files() {
        let dir = std::env::temp_dir().join(format!(
            "atelier-diff-test-nongit-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        assert!(diffs.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn staged_scope_only_reports_index_changes_not_worktree_edits() {
        let dir = diff_test_repo("staged-scope");
        // Stage a new file, then make an unrelated unstaged edit to the tracked file.
        std::fs::write(dir.join("staged.txt"), "staged content\n").unwrap();
        {
            let repo = git2::Repository::open(&dir).unwrap();
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("staged.txt")).unwrap();
            index.write().unwrap();
        }
        std::fs::write(dir.join("tracked.txt"), "line ONE\nline two\n").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "staged");
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "staged.txt");
        assert_eq!(diffs[0].status, "A");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unstaged_scope_only_reports_worktree_and_untracked_changes() {
        let dir = diff_test_repo("unstaged-scope");
        {
            let repo = git2::Repository::open(&dir).unwrap();
            let mut index = repo.index().unwrap();
            std::fs::write(dir.join("staged.txt"), "staged content\n").unwrap();
            index.add_path(Path::new("staged.txt")).unwrap();
            index.write().unwrap();
        }
        std::fs::write(dir.join("tracked.txt"), "line ONE\nline two\n").unwrap();
        std::fs::write(dir.join("new_file.txt"), "brand new\n").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "unstaged");
        let paths: Vec<&str> = diffs.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"tracked.txt"));
        assert!(paths.contains(&"new_file.txt"));
        assert!(!paths.contains(&"staged.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn all_scope_combines_staged_and_unstaged_changes_against_head() {
        let dir = diff_test_repo("all-scope");
        {
            let repo = git2::Repository::open(&dir).unwrap();
            let mut index = repo.index().unwrap();
            std::fs::write(dir.join("staged.txt"), "staged content\n").unwrap();
            index.add_path(Path::new("staged.txt")).unwrap();
            index.write().unwrap();
        }
        std::fs::write(dir.join("tracked.txt"), "line ONE\nline two\n").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        let paths: Vec<&str> = diffs.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"tracked.txt"), "unstaged change missing from All scope");
        assert!(paths.contains(&"staged.txt"), "staged change missing from All scope");

        std::fs::remove_dir_all(&dir).ok();
    }

    fn b64(s: &str) -> String {
        use base64::{engine::general_purpose::STANDARD, Engine};
        STANDARD.encode(s.as_bytes())
    }

    fn untracked_block(path: &str, content: &str) -> String {
        format!("===ATELIER_FILE===\n{path}\n{}\n===ATELIER_END===\n", b64(content))
    }

    #[test]
    fn parse_untracked_blocks_builds_all_additions_hunk_per_file() {
        let text = format!(
            "{}{}",
            untracked_block("new_a.txt", "first\nsecond\n"),
            untracked_block("sub/new_b.txt", "only line\n"),
        );
        let files = parse_untracked_blocks(&text);
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].path, "new_a.txt");
        assert_eq!(files[0].status, "?");
        assert_eq!(files[0].hunks[0].header, "@@ -0,0 +1,2 @@");
        assert_eq!(files[0].hunks[0].lines[0].content, "first");
        assert_eq!(files[0].hunks[0].lines[0].new_lineno, Some(1));
        assert_eq!(files[1].path, "sub/new_b.txt");
        assert_eq!(files[1].hunks[0].lines.len(), 1);
    }

    #[test]
    fn parse_untracked_blocks_skips_files_with_no_content() {
        let text = untracked_block("empty.txt", "");
        let files = parse_untracked_blocks(&text);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "empty.txt");
        assert!(files[0].hunks.is_empty());
    }

    #[test]
    fn parse_untracked_blocks_empty_input_yields_no_files() {
        assert!(parse_untracked_blocks("").is_empty());
    }

    #[test]
    fn parse_untracked_blocks_content_containing_the_markers_round_trips_safely() {
        // The whole point of base64 framing: a file whose *content* happens to
        // contain the literal marker text must not corrupt parsing, because
        // base64's alphabet excludes `_` and `=` never appears mid-stream.
        let hostile = "===ATELIER_FILE===\nsome text\n===ATELIER_END===\nmore\n";
        let text = format!(
            "{}{}",
            untracked_block("hostile.txt", hostile),
            untracked_block("after.txt", "still parsed\n"),
        );
        let files = parse_untracked_blocks(&text);
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].path, "hostile.txt");
        let joined: String = files[0].hunks[0].lines.iter().map(|l| l.content.clone() + "\n").collect();
        assert_eq!(joined, hostile);
        assert_eq!(files[1].path, "after.txt");
    }

    #[test]
    fn parse_untracked_blocks_invalid_base64_yields_empty_hunks_not_a_panic() {
        let text = "===ATELIER_FILE===\nbad.txt\nnot-valid-base64!!\n===ATELIER_END===\n";
        let files = parse_untracked_blocks(text);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "bad.txt");
    }

    #[test]
    fn build_remote_diff_command_staged_uses_cached() {
        let cmd = build_remote_diff_command("/repo", "staged");
        assert!(cmd.contains("diff --cached --no-color -U3"));
        assert!(!cmd.contains("HEAD"));
    }

    #[test]
    fn build_remote_diff_command_unstaged_has_no_ref_argument() {
        let cmd = build_remote_diff_command("/repo", "unstaged");
        assert!(cmd.contains("git -C '/repo' diff --no-color -U3 -- ."));
        assert!(!cmd.contains("--cached"));
        assert!(!cmd.contains("HEAD"));
    }

    #[test]
    fn build_remote_diff_command_all_resolves_head_with_empty_tree_fallback() {
        let cmd = build_remote_diff_command("/repo", "all");
        assert!(cmd.contains("rev-parse -q --verify HEAD"));
        assert!(cmd.contains(EMPTY_TREE_SHA));
        assert!(cmd.contains("diff \"$ref\""));
    }

    #[test]
    fn build_remote_diff_command_unknown_scope_defaults_to_all_behavior() {
        assert_eq!(build_remote_diff_command("/repo", "bogus"), build_remote_diff_command("/repo", "all"));
    }

    #[test]
    fn build_remote_diff_command_expands_a_tilde_folder() {
        let cmd = build_remote_diff_command("~/projects/api", "unstaged");
        assert!(cmd.contains("git -C \"$HOME\"/'projects/api' diff --no-color -U3 -- ."));
    }

    #[test]
    fn build_remote_untracked_command_runs_under_bash_with_pipefail() {
        let cmd = build_remote_untracked_command("/repo");
        assert!(cmd.starts_with("bash -c "));
        assert!(cmd.contains("set -o pipefail"));
        assert!(cmd.contains("ls-files -z --others --exclude-standard"));
        assert!(cmd.contains("read -r -d"));
    }

    #[test]
    fn build_remote_untracked_command_avoids_gnu_only_base64_flag() {
        // `base64 -w0` is GNU-coreutils-only (no BSD/macOS equivalent);
        // `base64 | tr -d '\n'` works on both.
        let cmd = build_remote_untracked_command("/repo");
        assert!(!cmd.contains("-w0"));
        assert!(cmd.contains("base64 | tr -d"));
    }

    #[test]
    fn build_remote_untracked_command_caps_bytes_read_per_file() {
        let cmd = build_remote_untracked_command("/repo");
        assert!(cmd.contains(&format!("head -c {}", UNTRACKED_FILE_CAP_BYTES)));
    }

    #[test]
    fn build_remote_untracked_command_expands_a_tilde_folder() {
        // Undo the outer `bash -c '...'` quoting (shell_escape's `'` -> `'\''`
        // round-trips exactly) to get back the raw inner script, proving $HOME
        // survives the nesting rather than getting quoted into literal text —
        // the concern with embedding remote_path_arg's output inside a script
        // that itself passes through shell_quote.
        let cmd = build_remote_untracked_command("~/projects");
        let quoted = cmd.strip_prefix("bash -c '").and_then(|s| s.strip_suffix('\'')).expect("bash -c '...' wrapper");
        let script = quoted.replace("'\\''", "'");
        assert!(script.contains("git -C \"$HOME\"/'projects' ls-files -z --others --exclude-standard"));
        assert!(script.contains(&format!("head -c {UNTRACKED_FILE_CAP_BYTES} -- \"$HOME\"/'projects'/\"$f\"")));
    }

    #[test]
    fn local_git_diff_shows_staged_additions_on_an_unborn_branch() {
        // No commits yet at all: head_tree() must fall back to `None` (an
        // empty tree) rather than erroring out, so a fresh repo's first
        // staged file still shows up as an addition.
        let dir = std::env::temp_dir().join(format!(
            "atelier-diff-test-unborn-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let repo = git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join("first.txt"), "hello\n").unwrap();
        {
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("first.txt")).unwrap();
            index.write().unwrap();
        }

        let staged = read_git_diff_blocking(dir.to_str().unwrap(), "staged");
        assert_eq!(staged.len(), 1);
        assert_eq!(staged[0].path, "first.txt");
        assert_eq!(staged[0].status, "A");

        let all = read_git_diff_blocking(dir.to_str().unwrap(), "all");
        assert!(all.iter().any(|f| f.path == "first.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    // ── Branches ────────────────────────────────────────────────────────────

    // Windows' global git config commonly sets core.autocrlf=true, which would
    // otherwise have libgit2 rewrite LF to CRLF on checkout — turn it off
    // per-repo so these tests' content assertions are platform-independent.
    fn disable_autocrlf(repo: &git2::Repository) {
        repo.config().unwrap().set_str("core.autocrlf", "false").unwrap();
    }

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
    fn parse_remote_repo_info_reports_not_a_repo() {
        let info = parse_remote_repo_info("REPO=false\n", "/repo");
        assert!(!info.is_repo);
        assert_eq!(info.branch, None);
    }

    #[test]
    fn parse_remote_repo_info_parses_branch_and_dirty_count() {
        let text = "REPO=true\nBRANCH=main\nTOPLEVEL=/repo\nWORKTREES_BEGIN\nworktree /repo\nHEAD abc\nbranch refs/heads/main\nWORKTREES_END\n M src/a.rs\n?? new.txt\n";
        let info = parse_remote_repo_info(text, "/repo");
        assert!(info.is_repo);
        assert_eq!(info.branch.as_deref(), Some("main"));
        assert_eq!(info.dirty_count, 2);
        assert!(info.worktrees.is_empty());
    }

    #[test]
    fn parse_remote_repo_info_detached_head_yields_no_branch() {
        let text = "REPO=true\nBRANCH=\nTOPLEVEL=/repo\nWORKTREES_BEGIN\nWORKTREES_END\n";
        let info = parse_remote_repo_info(text, "/repo");
        assert!(info.is_repo);
        assert_eq!(info.branch, None);
    }

    #[test]
    fn parse_remote_repo_info_lists_linked_worktrees_excluding_self() {
        let text = "REPO=true\nBRANCH=main\nTOPLEVEL=/repo\nWORKTREES_BEGIN\n\
worktree /repo\nHEAD abc\nbranch refs/heads/main\n\n\
worktree /repo-wt\nHEAD def\nbranch refs/heads/feature\n\
WORKTREES_END\n M src/a.rs\n";
        let info = parse_remote_repo_info(text, "/repo");
        assert_eq!(info.worktrees, vec![GitWorktreeInfo { path: "/repo-wt".to_string(), branch: Some("feature".to_string()) }]);
        assert_eq!(info.dirty_count, 1);
    }

    #[test]
    fn parse_remote_repo_info_self_excludes_via_toplevel_not_the_raw_folder_string() {
        // `folder` as stored can be `~`-relative or otherwise non-canonical;
        // self-exclusion must key on the remote's own TOPLEVEL resolution, not
        // a naive string compare against `folder`.
        let text = "REPO=true\nBRANCH=main\nTOPLEVEL=/home/u/repo\nWORKTREES_BEGIN\n\
worktree /home/u/repo\nHEAD abc\nbranch refs/heads/main\n\n\
worktree /home/u/repo-wt\nHEAD def\nbranch refs/heads/feature\n\
WORKTREES_END\n";
        let info = parse_remote_repo_info(text, "~/repo");
        assert_eq!(
            info.worktrees,
            vec![GitWorktreeInfo { path: "/home/u/repo-wt".to_string(), branch: Some("feature".to_string()) }]
        );
    }

    #[test]
    fn parse_remote_worktree_list_marks_detached_worktrees_branchless() {
        let text = "worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree /repo-detached\nHEAD def\ndetached\n";
        let worktrees = parse_remote_worktree_list(text, "/repo");
        assert_eq!(worktrees, vec![GitWorktreeInfo { path: "/repo-detached".to_string(), branch: None }]);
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
    fn remote_git_branches_inner_returns_err_for_unreachable_host() {
        let result = list_remote_git_branches_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }

    #[test]
    fn checkout_remote_git_branch_inner_returns_err_for_unreachable_host() {
        let result = checkout_remote_git_branch_inner("nonexistent-host-for-test", "/tmp", "main");
        assert!(result.is_err());
    }

    fn commit_log_test_repo(tag: &str, commit_count: usize) -> (std::path::PathBuf, Vec<String>) {
        let dir = diff_test_repo(tag);
        let repo = git2::Repository::open(&dir).unwrap();
        let sig = git2::Signature::now("Test", "test@example.com").unwrap();
        let mut hashes = vec![repo.head().unwrap().peel_to_commit().unwrap().id().to_string()];
        for i in 0..commit_count {
            std::fs::write(dir.join("tracked.txt"), format!("line {i}\n")).unwrap();
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("tracked.txt")).unwrap();
            let tree_id = index.write_tree().unwrap();
            index.write().unwrap();
            let tree = repo.find_tree(tree_id).unwrap();
            let parent = repo.head().unwrap().peel_to_commit().unwrap();
            let oid = repo.commit(Some("HEAD"), &sig, &sig, &format!("commit {i}"), &tree, &[&parent]).unwrap();
            hashes.push(oid.to_string());
        }
        hashes.reverse();
        (dir, hashes)
    }

    #[test]
    fn commit_log_returns_newest_first_page() {
        let (dir, hashes) = commit_log_test_repo("log-newest-first", 5);
        let page = read_git_commit_log_blocking(dir.to_str().unwrap(), 0, 3).unwrap();
        assert_eq!(page.len(), 3);
        assert_eq!(page.iter().map(|c| c.hash.clone()).collect::<Vec<_>>(), hashes[0..3]);
        std::fs::remove_dir_all(&dir).ok();
    }

    // A HEAD that resolves to garbage (as opposed to no repo at all, already
    // covered elsewhere) must fail the revwalk with `Err`, not come back as
    // an empty page indistinguishable from "no commits yet".
    #[test]
    fn read_git_commit_log_blocking_errors_on_a_corrupt_head_ref() {
        let (dir, _hashes) = commit_log_test_repo("log-corrupt-head", 1);
        let branch = {
            let repo = git2::Repository::open(&dir).unwrap();
            let head = repo.head().unwrap();
            head.shorthand().unwrap().to_string()
        };
        std::fs::write(dir.join(".git").join("refs").join("heads").join(&branch), b"not-a-valid-oid\n").unwrap();
        assert!(read_git_commit_log_blocking(dir.to_str().unwrap(), 0, 10).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_log_pages_past_the_first_page() {
        let (dir, hashes) = commit_log_test_repo("log-second-page", 5);
        let page = read_git_commit_log_blocking(dir.to_str().unwrap(), 1, 3).unwrap();
        assert_eq!(page.iter().map(|c| c.hash.clone()).collect::<Vec<_>>(), hashes[3..6]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_log_past_the_end_returns_empty() {
        let (dir, hashes) = commit_log_test_repo("log-past-end", 2);
        let page = read_git_commit_log_blocking(dir.to_str().unwrap(), 10, 3).unwrap();
        assert!(page.is_empty());
        std::fs::remove_dir_all(&dir).ok();
        let _ = hashes;
    }

    #[test]
    fn commit_log_defaults_a_zero_page_size_to_the_standard_page() {
        let (dir, _hashes) = commit_log_test_repo("log-zero-page-size", 1);
        let page = read_git_commit_log_blocking(dir.to_str().unwrap(), 0, 0).unwrap();
        assert_eq!(page.len(), 2);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_log_entries_carry_author_and_message() {
        let (dir, _hashes) = commit_log_test_repo("log-fields", 1);
        let page = read_git_commit_log_blocking(dir.to_str().unwrap(), 0, 10).unwrap();
        assert_eq!(page[0].author, "Test");
        assert_eq!(page[0].message, "commit 0");
        assert!(!page[0].date.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn parse_commit_log_records_splits_delimited_fields_not_by_readable_text() {
        // A subject containing the kind of punctuation a naive comma/colon/regex
        // split could misparse as a field boundary must still come through whole.
        let text = "\
aaa111\u{1f}Jane Doe\u{1f}2024-01-02T03:04:05+00:00\u{1f}fix: a, b: c (#42)\u{1e}\
bbb222\u{1f}J. Smith, Jr.\u{1f}2024-01-01T00:00:00+00:00\u{1f}initial\u{1e}";
        let entries = parse_commit_log_records(text);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].hash, "aaa111");
        assert_eq!(entries[0].author, "Jane Doe");
        assert_eq!(entries[0].date, "2024-01-02T03:04:05+00:00");
        assert_eq!(entries[0].message, "fix: a, b: c (#42)");
        assert_eq!(entries[1].author, "J. Smith, Jr.");
    }

    #[test]
    fn parse_commit_log_records_handles_empty_input() {
        assert!(parse_commit_log_records("").is_empty());
    }

    #[test]
    fn parse_commit_log_records_skips_a_record_missing_required_fields() {
        let text = format!("aaa111{}only-author\u{1e}", crate::commands::ssh::GIT_LOG_FIELD_SEP);
        assert!(parse_commit_log_records(&text).is_empty());
    }

    #[test]
    fn delta_status_maps_added_and_deleted() {
        assert_eq!(delta_status_char(git2::Delta::Added), "A");
        assert_eq!(delta_status_char(git2::Delta::Deleted), "D");
        assert_eq!(delta_status_char(git2::Delta::Renamed), "R");
        assert_eq!(delta_status_char(git2::Delta::Modified), "M");
    }

    #[test]
    fn commit_diff_reports_the_change_introduced_by_that_commit() {
        let (dir, hashes) = commit_log_test_repo("commit-diff", 1);
        let diffs = read_git_commit_diff_blocking(dir.to_str().unwrap(), &hashes[0]);
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "tracked.txt");
        assert_eq!(diffs[0].status, "M");
        assert!(diffs[0].hunks[0].lines.iter().any(|l| l.origin == '+' && l.content == "line 0"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_diff_on_the_root_commit_diffs_against_the_empty_tree() {
        let (dir, hashes) = commit_log_test_repo("commit-diff-root", 0);
        let root = hashes.last().unwrap();
        let diffs = read_git_commit_diff_blocking(dir.to_str().unwrap(), root);
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "tracked.txt");
        assert_eq!(diffs[0].status, "A");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_diff_for_unknown_hash_yields_no_files() {
        let dir = diff_test_repo("commit-diff-unknown");
        let diffs = read_git_commit_diff_blocking(dir.to_str().unwrap(), "0000000000000000000000000000000000000000");
        assert!(diffs.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_git_commit_log_inner_returns_err_for_unreachable_host() {
        let result = read_remote_git_commit_log_inner("nonexistent-host-for-test", "/tmp", 0, 50);
        assert!(result.is_err());
    }

    #[test]
    fn remote_git_commit_diff_inner_returns_err_for_unreachable_host() {
        let result = read_remote_git_commit_diff_inner("nonexistent-host-for-test", "/tmp", "abc123");
        assert!(result.is_err());
    }

    #[test]
    fn build_remote_commit_log_command_encodes_skip_and_max_count() {
        let cmd = build_remote_commit_log_command("/repo", 2, 10);
        assert!(cmd.contains("--skip=20"), "{cmd}");
        assert!(cmd.contains("--max-count=10"), "{cmd}");
        assert!(cmd.contains("%H\u{1f}%an\u{1f}%ad\u{1f}%s%x1e"), "{cmd}");
    }

    #[test]
    fn build_remote_commit_log_command_defaults_a_zero_page_size() {
        let cmd = build_remote_commit_log_command("/repo", 0, 0);
        assert!(cmd.contains(&format!("--max-count={COMMIT_LOG_PAGE_SIZE}")), "{cmd}");
        assert!(cmd.contains("--skip=0"), "{cmd}");
    }

    #[test]
    fn build_remote_commit_diff_command_quotes_the_hash_and_forces_first_parent() {
        let cmd = build_remote_commit_diff_command("/repo", "abc123");
        assert!(cmd.contains("'abc123'"), "{cmd}");
        assert!(cmd.contains("-m --first-parent"), "{cmd}");
        assert!(cmd.contains("--end-of-options"), "{cmd}");
    }

    #[test]
    fn build_remote_commit_diff_command_single_quote_escapes_a_hostile_hash() {
        let cmd = build_remote_commit_diff_command("/repo", "; rm -rf /");
        assert!(cmd.contains("'; rm -rf /'"), "{cmd}");
    }

    #[test]
    fn commit_diff_root_commit_and_missing_parent_are_not_conflated() {
        // The root commit (0 parents) legitimately diffs against the empty tree...
        let (dir, hashes) = commit_log_test_repo("commit-diff-root-vs-missing-parent", 1);
        let root = hashes.last().unwrap();
        let root_diffs = read_git_commit_diff_blocking(dir.to_str().unwrap(), root);
        assert_eq!(root_diffs[0].status, "A");

        // ...but a commit that DOES have a parent whose object simply doesn't
        // resolve (simulated by asking for a parent from a commit with none, or a
        // corrupt lookup) must not be silently treated as a root commit. This is
        // exercised indirectly: a non-root commit with a resolvable parent must
        // diff against that parent's tree, not the empty tree.
        let repo = git2::Repository::open(&dir).unwrap();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.parent_count(), 1);
        let child_diffs = read_git_commit_diff_blocking(dir.to_str().unwrap(), &head.id().to_string());
        assert_eq!(child_diffs[0].status, "M");

        std::fs::remove_dir_all(&dir).ok();
    }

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
        let status = parse_remote_sync_status("2\t3\n");
        assert_eq!(status, GitSyncStatus { has_upstream: true, ahead: 3, behind: 2 });
    }

    #[test]
    fn parse_remote_sync_status_on_empty_output_yields_no_upstream() {
        assert_eq!(parse_remote_sync_status(""), GitSyncStatus::default());
        assert_eq!(parse_remote_sync_status("   \n"), GitSyncStatus::default());
    }

    #[test]
    fn parse_remote_sync_status_on_malformed_output_yields_no_upstream() {
        assert_eq!(parse_remote_sync_status("not-a-number"), GitSyncStatus::default());
    }

    #[test]
    fn build_remote_sync_status_command_references_the_upstream_and_folder() {
        let cmd = build_remote_sync_status_command("/repo");
        assert!(cmd.contains("@{u}"), "{cmd}");
        assert!(cmd.contains("rev-list --left-right --count"), "{cmd}");
        assert!(cmd.contains("/repo"), "{cmd}");
    }

    #[test]
    fn git_sync_status_blocking_reports_no_upstream_when_none_configured() {
        let dir = diff_test_repo("sync-no-upstream");
        let status = git_sync_status_blocking(dir.to_str().unwrap());
        assert_eq!(status, GitSyncStatus::default());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn git_sync_status_blocking_on_a_non_repo_yields_no_upstream() {
        let dir = std::env::temp_dir().join(format!("atelier-sync-status-non-repo-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let status = git_sync_status_blocking(dir.to_str().unwrap());
        assert_eq!(status, GitSyncStatus::default());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn git_sync_status_blocking_on_an_unborn_branch_yields_no_upstream() {
        let dir = std::env::temp_dir().join(format!("atelier-sync-status-unborn-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        git2::Repository::init(&dir).unwrap();
        let status = git_sync_status_blocking(dir.to_str().unwrap());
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

        let status = git_sync_status_blocking(clone_dir.to_str().unwrap());
        assert_eq!(status, GitSyncStatus { has_upstream: true, ahead: 2, behind: 1 });

        std::fs::remove_dir_all(&clone_dir).ok();
        std::fs::remove_dir_all(&clone2_dir).ok();
        std::fs::remove_dir_all(&origin_dir).ok();
    }
}
