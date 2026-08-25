use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::AppError;
use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;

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

fn parse_git_status(output: &[u8]) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    for line in String::from_utf8_lossy(output).lines() {
        if line.len() < 4 { continue; }
        let x = &line[0..1];
        let y = &line[1..2];
        let path = line[3..].trim();
        let file_path = if let Some(pos) = path.find(" -> ") {
            path[pos + 4..].to_string()
        } else {
            path.to_string()
        };
        let status = if x != " " { x } else { y };
        map.insert(file_path, status.to_string());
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

fn git_statuses(folder: &str) -> Result<std::collections::HashMap<String, String>, git2::Error> {
    let repo = git2::Repository::discover(folder)?;
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .renames_head_to_index(true)
        .renames_index_to_workdir(true);
    let mut map = std::collections::HashMap::new();
    for entry in repo.statuses(Some(&mut opts))?.iter() {
        if let (Some(path), Some(c)) = (entry.path(), status_char(entry.status())) {
            map.insert(path.to_string(), c.to_string());
        }
    }
    Ok(map)
}

fn read_git_status_blocking(folder: &str) -> std::collections::HashMap<String, String> {
    git_statuses(folder).unwrap_or_default()
}

#[tauri::command]
pub async fn read_git_status(folder: String) -> std::collections::HashMap<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_git_status_blocking(&folder))
        .await
        .unwrap_or_default()
}

#[derive(Serialize, Default)]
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

fn git_repo_info_blocking(folder: &str) -> GitRepoInfo {
    let Ok(repo) = git2::Repository::discover(folder) else {
        return GitRepoInfo::default();
    };
    let branch = repo_branch(&repo);
    let dirty_count = git_statuses(folder).map(|m| m.len()).unwrap_or(0);
    let worktrees = git_worktrees(&repo, Path::new(folder));
    GitRepoInfo { is_repo: true, branch, dirty_count, worktrees }
}

#[tauri::command]
pub async fn read_git_repo_info(folder: String) -> GitRepoInfo {
    tauri::async_runtime::spawn_blocking(move || git_repo_info_blocking(&folder))
        .await
        .unwrap_or_default()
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

fn read_workspace_files_blocking(folder: &str) -> Vec<String> {
    git_all_files(folder).unwrap_or_default()
}

#[tauri::command]
pub async fn list_workspace_files(folder: String) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || read_workspace_files_blocking(&folder))
        .await
        .unwrap_or_default()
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
            current = Some(FileDiff { path, status: "M".to_string(), hunks: vec![] });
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

fn diff_to_file_diffs(diff: &git2::Diff, statuses: &std::collections::HashMap<String, String>) -> Vec<FileDiff> {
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
            let status = statuses.get(&path).cloned().unwrap_or_else(|| "M".to_string());
            files.borrow_mut().push(FileDiff { path, status, hunks: vec![] });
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
    let statuses = git_statuses(folder).unwrap_or_default();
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
    let Ok(diff) = diff else { return vec![] };
    diff_to_file_diffs(&diff, &statuses)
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
        files.push(FileDiff { path: path.to_string(), status: "?".to_string(), hunks });
    }
    files
}

fn read_remote_git_diff_inner(host: &str, folder: &str, scope: &str) -> Result<Vec<FileDiff>, AppError> {
    let diff_text = remote_diff_text(host, folder, scope)?;
    let mut files = parse_git_diff_text(&diff_text);
    // Degrade rather than fail outright: an untracked-listing error (e.g. no
    // `bash` on the remote) shouldn't wipe out the tracked diff that already
    // fetched successfully above.
    if scope != "staged" {
        files.extend(remote_untracked_files(host, folder).unwrap_or_default());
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

        let files = read_workspace_files_blocking(dir.to_str().unwrap());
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

        let files = read_workspace_files_blocking(dir.to_str().unwrap());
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
        assert!(read_workspace_files_blocking(dir.to_str().unwrap()).is_empty());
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
        let info = git_repo_info_blocking(dir.to_str().unwrap());
        assert!(!info.is_repo);
        assert_eq!(info.branch, None);
        assert_eq!(info.dirty_count, 0);
        assert!(info.worktrees.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn repo_info_on_clean_repo_reports_branch_and_no_dirty_files() {
        let dir = diff_test_repo("repo-info-clean");
        let info = git_repo_info_blocking(dir.to_str().unwrap());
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
        let info = git_repo_info_blocking(dir.to_str().unwrap());
        assert_eq!(info.dirty_count, 2);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn repo_info_lists_linked_worktrees_excluding_self() {
        let dir = diff_test_repo("repo-info-worktrees");
        let wt_dir = dir.parent().unwrap().join(format!("{}-wt", dir.file_name().unwrap().to_str().unwrap()));
        let repo = git2::Repository::open(&dir).unwrap();
        repo.worktree("feature-x", &wt_dir, None).unwrap();

        let info = git_repo_info_blocking(dir.to_str().unwrap());
        assert_eq!(info.worktrees.len(), 1);
        assert!(info.worktrees[0].path.ends_with("-wt"));
        // The reported path must be the plain path the caller can round-trip
        // through `addFolder`/`createWorkspace`, not `fs::canonicalize`'s
        // Windows `\\?\` verbatim-prefixed form — that would never match a
        // folder string stored by the frontend's own (non-canonicalizing)
        // folder picker, breaking the "already added" dedup check.
        assert!(!info.worktrees[0].path.contains("?"), "worktree path must not carry a \\\\?\\ verbatim prefix");

        let info_from_wt = git_repo_info_blocking(wt_dir.to_str().unwrap());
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

        let files = read_workspace_files_blocking(dir.join("pkg").to_str().unwrap());
        assert!(files.contains(&"inside.txt".to_string()));
        assert!(!files.iter().any(|f| f.contains("outside.txt")));
        assert!(!files.iter().any(|f| f.contains("tracked.txt")));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn workspace_files_excludes_deleted_files() {
        let dir = diff_test_repo("deleted-files");
        std::fs::remove_file(dir.join("tracked.txt")).unwrap();

        let files = read_workspace_files_blocking(dir.to_str().unwrap());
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
}
