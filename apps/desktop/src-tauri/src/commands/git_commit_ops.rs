// Whole-file stage/unstage only (no hunk-level staging) — see FileDiff.staged
// and stage_git_file/unstage_git_file below.

use crate::commands::fs::rel_escapes;
use crate::commands::git_status::folder_scope;
use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::AppError;
use std::path::Path;

// Stages `path` (relative to the repo root) as `git add` would: an existing
// working-tree file is added, a locally-deleted-but-still-tracked one is
// removed from the index — `Index::add_path` errors on a missing file, so the
// two cases can't share one call.
pub(crate) fn stage_git_file_blocking(folder: &str, path: &str) -> Result<(), AppError> {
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
// is simply dropped, matching git's own behavior). Done on the index entry
// itself rather than via `reset_default`, which treats `path` as a glob
// pathspec (`app/[id]/page.tsx` would also match `app/i/page.tsx`).
fn unstage_git_file_blocking(folder: &str, path: &str) -> Result<(), AppError> {
    if is_unsafe_repo_path(path) {
        return Err(AppError::git("Path must be relative to the repository"));
    }
    let repo = git2::Repository::discover(folder)?;
    let path = git_index_path(Path::new(path));
    // A directory in HEAD has no index entry of its own to restore (its files
    // do), so it counts as absent rather than resetting a whole subtree.
    let head_entry = head_tree_entry(&repo, Path::new(&path)).filter(|entry| entry.kind() != Some(git2::ObjectType::Tree));
    reset_index_path_to_head(&repo, &path, head_entry.as_ref())
}

// The `/`-separated form git keys index entries by, whatever separator or
// `./` prefix the caller used.
fn git_index_path(rel: &Path) -> String {
    rel.components()
        .filter_map(|c| match c {
            std::path::Component::Normal(name) => Some(name.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn head_tree_entry(repo: &git2::Repository, rel: &Path) -> Option<git2::TreeEntry<'static>> {
    repo.head().ok()?.peel_to_tree().ok()?.get_path(rel).ok()
}

fn reset_index_path_to_head(repo: &git2::Repository, path: &str, head_entry: Option<&git2::TreeEntry>) -> Result<(), AppError> {
    let mut index = repo.index()?;
    index.remove_path(Path::new(path))?;
    if let Some(entry) = head_entry {
        index.add(&head_index_entry(path, entry))?;
    }
    index.write()?;
    Ok(())
}

#[tauri::command]
pub async fn unstage_git_file(folder: String, path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || unstage_git_file_blocking(&folder, &path))
        .await
        .map_err(AppError::io)?
}

// Diff paths are repo-root-relative, so remote per-file commands run from the
// repository's top level rather than `folder` (which may be a subdirectory),
// with every path taken literally rather than as a glob pathspec.
fn build_remote_root_git_command(folder: &str, script: &str) -> String {
    let safe = remote_path_arg(folder);
    let script = format!("top=$(git -C {safe} rev-parse --show-toplevel) && cd -- \"$top\" && export GIT_LITERAL_PATHSPECS=1 && {script}");
    format!("bash -c {}", shell_quote(&script))
}

fn build_stage_remote_git_file_command(folder: &str, path: &str) -> String {
    build_remote_root_git_command(folder, &format!("git add --end-of-options {}", shell_quote(path)))
}

fn stage_remote_git_file_inner(host: &str, folder: &str, path: &str) -> Result<(), AppError> {
    run_remote_git(host, &build_stage_remote_git_file_command(folder, path))
}

#[tauri::command]
pub async fn stage_remote_git_file(host: String, folder: String, path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || stage_remote_git_file_inner(&host, &folder, &path))
        .await
        .map_err(AppError::io)?
}

fn build_unstage_remote_git_file_command(folder: &str, path: &str) -> String {
    build_remote_root_git_command(folder, &format!("git restore --staged --end-of-options {}", shell_quote(path)))
}

fn unstage_remote_git_file_inner(host: &str, folder: &str, path: &str) -> Result<(), AppError> {
    run_remote_git(host, &build_unstage_remote_git_file_command(folder, path))
}

#[tauri::command]
pub async fn unstage_remote_git_file(host: String, folder: String, path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || unstage_remote_git_file_inner(&host, &folder, &path))
        .await
        .map_err(AppError::io)?
}

fn run_remote_git(host: &str, command: &str) -> Result<(), AppError> {
    let output = ssh_exec(host, command).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)
}

// `git add -A -- .`: new, modified and deleted files alike under the workspace
// folder (the diff's scope), honoring .gitignore.
fn stage_all_git_changes_blocking(folder: &str) -> Result<(), AppError> {
    let repo = git2::Repository::discover(folder)?;
    let (prefix, spec) = folder_scope(&repo, Path::new(folder));
    let mut in_folder = |path: &Path, _: &[u8]| -> i32 {
        if path.to_str().is_some_and(|p| p.starts_with(&prefix)) { 0 } else { 1 }
    };
    let mut index = repo.index()?;
    index.add_all([&spec], git2::IndexAddOption::DEFAULT, Some(&mut in_folder))?;
    index.update_all([&spec], Some(&mut in_folder))?;
    index.write()?;
    Ok(())
}

#[tauri::command]
pub async fn stage_all_git_changes(folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || stage_all_git_changes_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

fn build_stage_all_remote_command(folder: &str) -> String {
    format!("git -C {} add -A -- .", remote_path_arg(folder))
}

#[tauri::command]
pub async fn stage_all_remote_git_changes(host: String, folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || run_remote_git(&host, &build_stage_all_remote_command(&folder)))
        .await
        .map_err(AppError::io)?
}

// `git reset` (mixed): the index goes back to HEAD, the worktree is untouched.
// An unborn branch has no HEAD to reset to, so its index is simply emptied.
fn unstage_all_git_changes_blocking(folder: &str) -> Result<(), AppError> {
    let repo = git2::Repository::discover(folder)?;
    match repo.head().ok().and_then(|h| h.peel(git2::ObjectType::Commit).ok()) {
        Some(head) => repo.reset(&head, git2::ResetType::Mixed, None)?,
        None => {
            let mut index = repo.index()?;
            index.clear()?;
            index.write()?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn unstage_all_git_changes(folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || unstage_all_git_changes_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

fn build_unstage_all_remote_command(folder: &str) -> String {
    format!("git -C {} reset -q", remote_path_arg(folder))
}

#[tauri::command]
pub async fn unstage_all_remote_git_changes(host: String, folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || run_remote_git(&host, &build_unstage_all_remote_command(&folder)))
        .await
        .map_err(AppError::io)?
}

fn is_git_dir_name(segment: &str) -> bool {
    let name = segment.trim_end_matches(['.', ' ']);
    name.eq_ignore_ascii_case(".git") || name.eq_ignore_ascii_case("git~1")
}

// A frontend-supplied path that must name exactly one entry inside the
// working tree. Split on both `/` and `\` so the one rule covers local
// (Windows) and remote (POSIX) paths alike. Control characters are refused
// outright: the remote shell strips a trailing newline from command
// substitutions, which would let `evil\n/file` check a different parent.
// That includes TAB, which a real filename could hold — rare enough that one
// blanket rule beats reasoning about which control characters are safe.
fn is_unsafe_repo_path(path: &str) -> bool {
    path.is_empty()
        || path.starts_with('/')
        || path.chars().any(char::is_control)
        || rel_escapes(Path::new(path))
        || path.split(['/', '\\']).any(|segment| segment.is_empty() || segment == "." || segment == "..")
}

// Discard can delete files, so its path must also stay out of git's own metadata.
fn validate_discard_path(path: &str) -> Result<(), AppError> {
    let invalid = is_unsafe_repo_path(path) || path.split(['/', '\\']).any(is_git_dir_name);
    if invalid {
        return Err(AppError::git("Path must be relative to the repository and outside .git"));
    }
    Ok(())
}

fn has_linked_ancestor(workdir: &Path, rel: &Path) -> bool {
    let mut current = workdir.to_path_buf();
    let mut components = rel.components().peekable();
    while let Some(component) = components.next() {
        if components.peek().is_none() {
            return false;
        }
        current.push(component);
        if std::fs::symlink_metadata(&current).is_ok_and(|m| m.file_type().is_symlink()) {
            return true;
        }
    }
    false
}

fn head_index_entry(path: &str, entry: &git2::TreeEntry) -> git2::IndexEntry {
    git2::IndexEntry {
        ctime: git2::IndexTime::new(0, 0),
        mtime: git2::IndexTime::new(0, 0),
        dev: 0,
        ino: 0,
        mode: entry.filemode() as u32,
        uid: 0,
        gid: 0,
        file_size: 0,
        id: entry.id(),
        flags: path.len().min(0xfff) as u16,
        flags_extended: 0,
        path: path.as_bytes().to_vec(),
    }
}

// Throws away every change to `path` relative to HEAD, staged and unstaged,
// matching the Diff panel's "all" scope (HEAD vs worktree). A HEAD blob is
// restored to index and worktree; a path HEAD doesn't track is deleted, but
// only when git itself reports it as untracked or newly added — git never
// reports a path beyond a symlink or inside `.git`, so that gate keeps the
// deletion inside the working tree. Index and checkout calls take the path
// literally, never as a glob pathspec (`app/[id]/page.tsx` names one file).
fn discard_git_file_blocking(folder: &str, path: &str) -> Result<(), AppError> {
    validate_discard_path(path)?;
    let repo = git2::Repository::discover(folder)?;
    let workdir = repo.workdir().ok_or_else(|| AppError::git("Repository has no working tree"))?.to_path_buf();
    let path = git_index_path(Path::new(path));
    let rel = Path::new(&path);
    if has_linked_ancestor(&workdir, rel) {
        return Err(AppError::git("Path must not pass through a symbolic link"));
    }
    let nothing_to_discard = || AppError::git(format!("'{path}' has no changes to discard"));
    let status = repo.status_file(rel).map_err(|_| nothing_to_discard())?;
    let head_blob = head_tree_entry(&repo, rel).filter(|entry| entry.kind() == Some(git2::ObjectType::Blob));
    if let Some(entry) = head_blob {
        reset_index_path_to_head(&repo, &path, Some(&entry))?;
        let mut checkout = git2::build::CheckoutBuilder::new();
        checkout.force().disable_pathspec_match(true).path(&path);
        repo.checkout_head(Some(&mut checkout))?;
        return Ok(());
    }
    if !status.intersects(git2::Status::WT_NEW | git2::Status::INDEX_NEW) {
        return Err(nothing_to_discard());
    }
    let target = workdir.join(rel);
    let removable = match std::fs::symlink_metadata(&target) {
        Ok(meta) => meta.is_file() || (meta.file_type().is_symlink() && !target.is_dir()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
        Err(e) => return Err(AppError::io(e)),
    };
    if !removable {
        return Err(AppError::git(format!("'{path}' is not a regular file")));
    }
    reset_index_path_to_head(&repo, &path, None)?;
    match std::fs::remove_file(&target) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(AppError::io(e)),
        _ => Ok(()),
    }
}

#[tauri::command]
pub async fn discard_git_file(folder: String, path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || discard_git_file_blocking(&folder, &path))
        .await
        .map_err(AppError::io)?
}

// Same contract as discard_git_file_blocking, as one remote script: restore
// when HEAD holds a blob at the path, delete only when git lists the exact
// path as untracked or newly added, refuse otherwise. `git diff --cached`
// never looks at the worktree, so before anything destructive the script
// itself refuses a path whose parent chain holds a symlink, or (for Git for
// Windows junctions, which `-L` doesn't see) resolves outside the top level —
// taken as `pwd -P` after the `cd`, since MSYS `realpath` leaves a `C:/…`
// path in a different form from the relative one it resolves.
fn build_remote_discard_guard(path: &str) -> String {
    let p = shell_quote(path);
    let linked = shell_quote(&format!("{path} must not pass through a symbolic link"));
    // `printf x` keeps command substitution from eating a trailing newline
    // in the resolved paths; `${…%?x}` then drops realpath's/pwd's own one.
    format!(
        "d={p}; while :; do case $d in */*) d=${{d%/*}};; *) break;; esac; \
         if [ -L \"$d\" ]; then printf '%s\\n' {linked} >&2; exit 1; fi; done; \
         case {p} in */*) parent={p}; parent=${{parent%/*}};; *) parent=.;; esac; if [ -e \"$parent\" ]; then \
         real=$(realpath -- \"$parent\" && printf x) && rtop=$(pwd -P && printf x) || exit 1; \
         real=${{real%?x}}; rtop=${{rtop%?x}}; rtop=${{rtop%/}}; \
         case \"$real/\" in \"$rtop\"/*) ;; *) printf '%s\\n' {linked} >&2; exit 1;; esac; fi;"
    )
}

fn build_discard_remote_git_file_command(folder: &str, path: &str) -> String {
    let p = shell_quote(path);
    let guard = build_remote_discard_guard(path);
    let refusal = shell_quote(&format!("{path} has no changes to discard"));
    build_remote_root_git_command(
        folder,
        &format!(
            "{guard} \
             if [ \"$(git cat-file -t HEAD:{p} 2>/dev/null)\" = blob ]; then git reset -q -- {p} && git checkout HEAD -- {p}; \
             elif [ \"$(git ls-files -z --others --exclude-standard -- {p} | tr -d '\\000')\" = {p} ] \
             || [ \"$(git diff --cached -z --no-renames --name-only --diff-filter=A -- {p} | tr -d '\\000')\" = {p} ]; \
             then git rm -q --cached --ignore-unmatch -- {p} && rm -f -- {p}; \
             else printf '%s\\n' {refusal} >&2; exit 1; fi"
        ),
    )
}

fn discard_remote_git_file_inner(host: &str, folder: &str, path: &str) -> Result<(), AppError> {
    validate_discard_path(path)?;
    run_remote_git(host, &build_discard_remote_git_file_command(folder, path))
}

#[tauri::command]
pub async fn discard_remote_git_file(host: String, folder: String, path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || discard_remote_git_file_inner(&host, &folder, &path))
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_diff::read_git_diff_blocking;
    use crate::commands::git_status::git_statuses;
    use crate::commands::git_test_support::{commit_test_files, diff_test_repo, disable_autocrlf, set_test_identity};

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
    fn stage_remote_git_file_inner_returns_err_for_unreachable_host() {
        let result = stage_remote_git_file_inner("nonexistent-host-for-test", "/tmp", "a.txt");
        assert!(result.is_err());
    }

    #[test]
    fn unstage_remote_git_file_inner_returns_err_for_unreachable_host() {
        let result = unstage_remote_git_file_inner("nonexistent-host-for-test", "/tmp", "a.txt");
        assert!(result.is_err());
    }

    fn remote_script(cmd: &str) -> String {
        let quoted = cmd.strip_prefix("bash -c '").and_then(|s| s.strip_suffix('\'')).expect("bash -c '...' wrapper");
        quoted.replace("'\\''", "'")
    }

    const ROOT_PREFIX: &str = "top=$(git -C '/home/user/project/sub' rev-parse --show-toplevel) && cd -- \"$top\" && export GIT_LITERAL_PATHSPECS=1 && ";

    #[test]
    fn build_stage_remote_git_file_command_runs_from_the_repo_root_and_guards_a_leading_dash() {
        let cmd = build_stage_remote_git_file_command("/home/user/project/sub", "-weird.txt");
        assert_eq!(remote_script(&cmd), format!("{ROOT_PREFIX}git add --end-of-options '-weird.txt'"));
    }

    #[test]
    fn build_unstage_remote_git_file_command_runs_from_the_repo_root() {
        let cmd = build_unstage_remote_git_file_command("/home/user/project/sub", "src/a.rs");
        assert_eq!(remote_script(&cmd), format!("{ROOT_PREFIX}git restore --staged --end-of-options 'src/a.rs'"));
    }

    #[test]
    fn build_stage_remote_git_file_command_escapes_a_single_quote_in_the_path() {
        let cmd = build_stage_remote_git_file_command("/repo", "it's.txt");
        assert!(remote_script(&cmd).ends_with("git add --end-of-options 'it'\\''s.txt'"));
    }

    #[test]
    fn build_remote_root_git_command_expands_a_tilde_folder() {
        let cmd = build_stage_remote_git_file_command("~/repo", "a.txt");
        assert!(remote_script(&cmd).starts_with("top=$(git -C \"$HOME\"/'repo' rev-parse --show-toplevel) && cd -- \"$top\""));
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
    fn stage_all_git_changes_stages_new_modified_and_deleted_files() {
        let dir = diff_test_repo("stage-all");
        let folder = dir.to_str().unwrap();
        std::fs::write(dir.join("new_file.txt"), "new\n").unwrap();
        std::fs::remove_file(dir.join("tracked.txt")).unwrap();

        stage_all_git_changes_blocking(folder).unwrap();

        assert!(is_staged(folder, "new_file.txt"));
        assert!(is_staged(folder, "tracked.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn stage_all_git_changes_in_a_subfolder_workspace_leaves_the_rest_of_the_repo_unstaged() {
        let dir = diff_test_repo("stage-all-subfolder");
        let root = dir.to_str().unwrap();
        commit_test_files(&dir, &[("apps/web/page.txt", "one\n"), ("apps/web/gone.txt", "deleted soon\n")]);
        std::fs::write(dir.join("apps/web/page.txt"), "two\n").unwrap();
        std::fs::write(dir.join("apps/web/new.txt"), "new\n").unwrap();
        std::fs::remove_file(dir.join("apps/web/gone.txt")).unwrap();
        std::fs::write(dir.join("tracked.txt"), "root change\n").unwrap();

        stage_all_git_changes_blocking(dir.join("apps/web").to_str().unwrap()).unwrap();

        assert!(is_staged(root, "apps/web/page.txt"));
        assert!(is_staged(root, "apps/web/new.txt"));
        assert!(is_staged(root, "apps/web/gone.txt"));
        assert!(!is_staged(root, "tracked.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    // libgit2 globs can't express these folders literally (`[id]` is a class,
    // and `?` or `*` would cross `/`), so the prefix check has to hold.
    #[test]
    fn stage_all_git_changes_matches_a_folder_with_glob_characters_literally() {
        for (folder, outside) in [("app/[id]", vec!["app/i/page.txt"]), ("a!b", vec!["axb/page.txt", "a/b/page.txt"])] {
            let dir = diff_test_repo("stage-all-glob");
            let root = dir.to_str().unwrap();
            let inside = format!("{folder}/page.txt");
            let mut files = vec![(inside.as_str(), "one\n")];
            files.extend(outside.iter().map(|p| (*p, "one\n")));
            commit_test_files(&dir, &files);
            for (path, _) in &files {
                std::fs::write(dir.join(path), "two\n").unwrap();
            }

            stage_all_git_changes_blocking(dir.join(folder).to_str().unwrap()).unwrap();

            assert!(is_staged(root, &inside), "{folder}");
            for path in &outside {
                assert!(!is_staged(root, path), "{folder}: {path}");
            }

            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn unstage_all_git_changes_resets_the_index_but_keeps_worktree_edits() {
        let dir = diff_test_repo("unstage-all");
        let folder = dir.to_str().unwrap();
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        std::fs::write(dir.join("new_file.txt"), "new\n").unwrap();
        stage_all_git_changes_blocking(folder).unwrap();

        unstage_all_git_changes_blocking(folder).unwrap();

        assert!(!is_staged(folder, "tracked.txt"));
        assert!(!is_staged(folder, "new_file.txt"));
        assert_eq!(std::fs::read_to_string(dir.join("tracked.txt")).unwrap(), "changed\n");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unstage_all_git_changes_empties_the_index_on_an_unborn_branch() {
        let dir = std::env::temp_dir().join(format!(
            "atelier-unstage-all-unborn-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "a\n").unwrap();
        let folder = dir.to_str().unwrap();
        stage_all_git_changes_blocking(folder).unwrap();

        unstage_all_git_changes_blocking(folder).unwrap();

        assert_eq!(git2::Repository::open(&dir).unwrap().index().unwrap().len(), 0);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn discard_git_file_restores_staged_and_unstaged_edits_to_head() {
        let dir = diff_test_repo("discard-modified");
        let folder = dir.to_str().unwrap();
        disable_autocrlf(&git2::Repository::open(&dir).unwrap());
        std::fs::write(dir.join("tracked.txt"), "staged\n").unwrap();
        stage_git_file_blocking(folder, "tracked.txt").unwrap();
        std::fs::write(dir.join("tracked.txt"), "unstaged\n").unwrap();

        discard_git_file_blocking(folder, "tracked.txt").unwrap();

        assert_eq!(std::fs::read_to_string(dir.join("tracked.txt")).unwrap(), "line one\nline two\n");
        assert!(read_git_diff_blocking(folder, "all").is_empty());
        assert!(!is_staged(folder, "tracked.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn discard_git_file_restores_a_deleted_file() {
        let dir = diff_test_repo("discard-deleted");
        let folder = dir.to_str().unwrap();
        std::fs::remove_file(dir.join("tracked.txt")).unwrap();

        discard_git_file_blocking(folder, "tracked.txt").unwrap();

        assert!(dir.join("tracked.txt").is_file());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn discard_git_file_deletes_an_untracked_file() {
        let dir = diff_test_repo("discard-untracked");
        let folder = dir.to_str().unwrap();
        std::fs::write(dir.join("new_file.txt"), "new\n").unwrap();

        discard_git_file_blocking(folder, "new_file.txt").unwrap();

        assert!(!dir.join("new_file.txt").exists());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn discard_git_file_drops_a_newly_staged_file_from_index_and_disk() {
        let dir = diff_test_repo("discard-staged-new");
        let folder = dir.to_str().unwrap();
        std::fs::write(dir.join("new_file.txt"), "new\n").unwrap();
        stage_git_file_blocking(folder, "new_file.txt").unwrap();

        discard_git_file_blocking(folder, "new_file.txt").unwrap();

        assert!(!dir.join("new_file.txt").exists());
        assert!(read_git_diff_blocking(folder, "all").is_empty());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn discard_git_file_rejects_paths_escaping_the_repository() {
        let dir = diff_test_repo("discard-escape");
        let folder = dir.to_str().unwrap();

        assert!(discard_git_file_blocking(folder, "../outside.txt").is_err());
        assert!(discard_git_file_blocking(folder, "").is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn discard_git_file_refuses_git_metadata() {
        let dir = diff_test_repo("discard-git-dir");
        let folder = dir.to_str().unwrap();

        assert!(discard_git_file_blocking(folder, ".git/config").is_err());
        assert!(discard_git_file_blocking(folder, ".git/HEAD").is_err());
        assert!(dir.join(".git/config").is_file());
        assert!(dir.join(".git/HEAD").is_file());

        std::fs::remove_dir_all(&dir).ok();
    }

    fn link_dir(link: &Path, target: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        {
            let status = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(link)
                .arg(target)
                .output()
                .unwrap()
                .status;
            assert!(status.success(), "mklink /J failed");
        }
    }

    fn commit_all(dir: &Path, message: &str) {
        let folder = dir.to_str().unwrap();
        stage_all_git_changes_blocking(folder).unwrap();
        commit_git_changes_blocking(folder, message, None).unwrap();
    }

    #[test]
    fn discard_git_file_refuses_a_path_whose_tracked_parent_was_replaced_by_a_link() {
        let dir = diff_test_repo("discard-linked-parent");
        let outside = diff_test_repo("discard-linked-outside");
        let folder = dir.to_str().unwrap();
        set_test_identity(&dir);
        disable_autocrlf(&git2::Repository::open(&dir).unwrap());
        std::fs::create_dir_all(dir.join("conf")).unwrap();
        std::fs::write(dir.join("conf/file.txt"), "tracked\n").unwrap();
        commit_all(&dir, "add conf");
        std::fs::remove_dir_all(dir.join("conf")).unwrap();
        std::fs::write(outside.join("file.txt"), "keep me\n").unwrap();
        std::fs::write(outside.join("new.txt"), "keep me too\n").unwrap();
        link_dir(&dir.join("conf"), &outside);
        assert!(has_linked_ancestor(&dir, Path::new("conf/file.txt")));

        assert!(discard_git_file_blocking(folder, "conf/file.txt").is_err());
        assert!(discard_git_file_blocking(folder, "conf/new.txt").is_err());
        assert_eq!(std::fs::read_to_string(outside.join("file.txt")).unwrap(), "keep me\n");
        assert_eq!(std::fs::read_to_string(outside.join("new.txt")).unwrap(), "keep me too\n");

        std::fs::remove_dir(dir.join("conf")).or_else(|_| std::fs::remove_file(dir.join("conf"))).ok();
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&outside).ok();
    }

    #[test]
    fn discard_git_file_refuses_an_untracked_link_to_a_directory() {
        let dir = diff_test_repo("discard-untracked-dir-link");
        let outside = diff_test_repo("discard-untracked-dir-link-outside");
        let folder = dir.to_str().unwrap();
        link_dir(&dir.join("linked"), &outside);

        let err = discard_git_file_blocking(folder, "linked");
        assert!(err.is_err());
        assert!(dir.join("linked").exists());
        assert!(outside.join("tracked.txt").is_file());

        std::fs::remove_dir(dir.join("linked")).or_else(|_| std::fs::remove_file(dir.join("linked"))).ok();
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&outside).ok();
    }

    #[test]
    fn unstage_git_file_treats_glob_characters_literally() {
        let dir = diff_test_repo("unstage-glob");
        let folder = dir.to_str().unwrap();
        set_test_identity(&dir);
        for p in ["app/[id]", "app/i"] {
            std::fs::create_dir_all(dir.join(p)).unwrap();
        }
        std::fs::write(dir.join("app/[id]/page.tsx"), "bracket\n").unwrap();
        std::fs::write(dir.join("app/i/page.tsx"), "plain\n").unwrap();
        commit_all(&dir, "add pages");
        std::fs::write(dir.join("app/[id]/page.tsx"), "bracket edited\n").unwrap();
        std::fs::write(dir.join("app/i/page.tsx"), "plain edited\n").unwrap();
        stage_git_file_blocking(folder, "app/[id]/page.tsx").unwrap();
        stage_git_file_blocking(folder, "app/i/page.tsx").unwrap();

        unstage_git_file_blocking(folder, "app/[id]/page.tsx").unwrap();

        assert!(!is_staged(folder, "app/[id]/page.tsx"));
        assert!(is_staged(folder, "app/i/page.tsx"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn discard_git_file_refuses_a_directory() {
        let dir = diff_test_repo("discard-directory");
        let folder = dir.to_str().unwrap();
        std::fs::create_dir_all(dir.join("newdir")).unwrap();
        std::fs::write(dir.join("newdir/a.txt"), "new\n").unwrap();

        assert!(discard_git_file_blocking(folder, "newdir").is_err());
        assert!(dir.join("newdir/a.txt").is_file());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn discard_git_file_errors_when_the_path_has_no_changes() {
        let dir = diff_test_repo("discard-unchanged");
        let folder = dir.to_str().unwrap();

        assert!(discard_git_file_blocking(folder, "missing.txt").is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn discard_git_file_treats_glob_characters_literally() {
        let dir = diff_test_repo("discard-glob");
        let folder = dir.to_str().unwrap();
        set_test_identity(&dir);
        disable_autocrlf(&git2::Repository::open(&dir).unwrap());
        for p in ["app/[id]", "app/i", "lib"] {
            std::fs::create_dir_all(dir.join(p)).unwrap();
        }
        std::fs::write(dir.join("app/[id]/page.tsx"), "bracket\n").unwrap();
        std::fs::write(dir.join("app/i/page.tsx"), "plain\n").unwrap();
        stage_git_file_blocking(folder, "app/[id]/page.tsx").unwrap();
        stage_git_file_blocking(folder, "app/i/page.tsx").unwrap();
        commit_git_changes_blocking(folder, "add pages", None).unwrap();
        std::fs::write(dir.join("app/[id]/page.tsx"), "bracket edited\n").unwrap();
        std::fs::write(dir.join("app/i/page.tsx"), "plain edited\n").unwrap();
        stage_git_file_blocking(folder, "app/i/page.tsx").unwrap();
        std::fs::write(dir.join("lib/[x].ts"), "new\n").unwrap();
        std::fs::write(dir.join("lib/x.ts"), "new\n").unwrap();

        discard_git_file_blocking(folder, "app/[id]/page.tsx").unwrap();
        discard_git_file_blocking(folder, "lib/[x].ts").unwrap();

        assert_eq!(std::fs::read_to_string(dir.join("app/[id]/page.tsx")).unwrap(), "bracket\n");
        assert_eq!(std::fs::read_to_string(dir.join("app/i/page.tsx")).unwrap(), "plain edited\n");
        assert!(is_staged(folder, "app/i/page.tsx"));
        assert!(!dir.join("lib/[x].ts").exists());
        assert!(dir.join("lib/x.ts").is_file());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn build_stage_all_remote_command_runs_add_all() {
        assert_eq!(build_stage_all_remote_command("/repo"), "git -C '/repo' add -A -- .");
    }

    #[test]
    fn build_unstage_all_remote_command_runs_a_quiet_reset() {
        assert_eq!(build_unstage_all_remote_command("~/repo"), "git -C \"$HOME\"/'repo' reset -q");
    }

    #[test]
    fn build_remote_discard_guard_walks_parents_by_parameter_expansion_and_checks_containment() {
        let p = "'app/[id]/page.tsx'";
        let linked = "'app/[id]/page.tsx must not pass through a symbolic link'";
        assert_eq!(
            build_remote_discard_guard("app/[id]/page.tsx"),
            format!(
                "d={p}; while :; do case $d in */*) d=${{d%/*}};; *) break;; esac; \
                 if [ -L \"$d\" ]; then printf '%s\\n' {linked} >&2; exit 1; fi; done; \
                 case {p} in */*) parent={p}; parent=${{parent%/*}};; *) parent=.;; esac; if [ -e \"$parent\" ]; then \
                 real=$(realpath -- \"$parent\" && printf x) && rtop=$(pwd -P && printf x) || exit 1; \
                 real=${{real%?x}}; rtop=${{rtop%?x}}; rtop=${{rtop%/}}; \
                 case \"$real/\" in \"$rtop\"/*) ;; *) printf '%s\\n' {linked} >&2; exit 1;; esac; fi;"
            )
        );
    }

    #[test]
    fn build_discard_remote_git_file_command_guards_links_then_restores_or_deletes_only_a_git_reported_new_file() {
        let cmd = build_discard_remote_git_file_command("/home/user/project/sub", "app/[id]/page.tsx");
        let p = "'app/[id]/page.tsx'";
        let guard = build_remote_discard_guard("app/[id]/page.tsx");
        assert_eq!(
            remote_script(&cmd),
            format!(
                "{ROOT_PREFIX}{guard} \
                 if [ \"$(git cat-file -t HEAD:{p} 2>/dev/null)\" = blob ]; then git reset -q -- {p} && git checkout HEAD -- {p}; \
                 elif [ \"$(git ls-files -z --others --exclude-standard -- {p} | tr -d '\\000')\" = {p} ] \
                 || [ \"$(git diff --cached -z --no-renames --name-only --diff-filter=A -- {p} | tr -d '\\000')\" = {p} ]; \
                 then git rm -q --cached --ignore-unmatch -- {p} && rm -f -- {p}; \
                 else printf '%s\\n' 'app/[id]/page.tsx has no changes to discard' >&2; exit 1; fi"
            )
        );
    }

    // Runs the guard under a real bash in a scratch directory. Skips when no
    // bash is available; on Windows only Git for Windows' bash is used (the
    // `bash` on PATH may be WSL's, which can't see this filesystem the same way).
    fn guard_shell() -> Option<std::path::PathBuf> {
        if cfg!(windows) {
            let output = std::process::Command::new("git").arg("--exec-path").output().ok()?;
            let exec_path = std::path::PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
            return exec_path.ancestors().map(|dir| dir.join("bin").join("bash.exe")).find(|bash| bash.is_file());
        }
        let ok = std::process::Command::new("bash").arg("-c").arg("true").output().is_ok_and(|o| o.status.success());
        ok.then(|| "bash".into())
    }

    fn run_guard(shell: &Path, root: &Path, path: &str) -> bool {
        let script = format!("{} printf ok", build_remote_discard_guard(path));
        let output = std::process::Command::new(shell).arg("-c").arg(script).current_dir(root).output().unwrap();
        output.status.success() && String::from_utf8_lossy(&output.stdout) == "ok"
    }

    #[test]
    fn remote_discard_guard_refuses_a_linked_parent_and_allows_ordinary_paths() {
        let Some(shell) = guard_shell() else {
            eprintln!("skipping: no bash available");
            return;
        };
        let root = diff_test_repo("guard-smoke");
        let outside = diff_test_repo("guard-smoke-outside");
        std::fs::write(outside.join("x.txt"), "keep me\n").unwrap();
        std::fs::create_dir_all(root.join("sub/deep")).unwrap();
        std::fs::create_dir_all(root.join("nested")).unwrap();
        link_dir(&root.join("conf"), &outside);
        link_dir(&root.join("nested").join("j"), &outside);

        assert!(!run_guard(&shell, &root, "conf/x.txt"));
        assert!(!run_guard(&shell, &root, "nested/j/x.txt"));
        assert!(run_guard(&shell, &root, "new.txt"));
        assert!(run_guard(&shell, &root, "sub/deep/new.txt"));
        assert!(run_guard(&shell, &root, "missing/dir/x.txt"));
        assert_eq!(std::fs::read_to_string(outside.join("x.txt")).unwrap(), "keep me\n");

        for link in [root.join("conf"), root.join("nested").join("j")] {
            std::fs::remove_dir(&link).or_else(|_| std::fs::remove_file(&link)).ok();
        }
        std::fs::remove_dir_all(&root).ok();
        std::fs::remove_dir_all(&outside).ok();
    }

    #[test]
    fn build_discard_remote_git_file_command_checks_links_before_any_destructive_step() {
        let script = remote_script(&build_discard_remote_git_file_command("/repo", "a/b.txt"));
        let guard = script.find("if [ -L \"$d\" ]").expect("ancestor symlink guard");
        let realpath = script.find("case \"$real/\" in").expect("realpath containment guard");
        for destructive in ["git checkout HEAD", "git rm -q --cached", "rm -f --"] {
            assert!(guard < script.find(destructive).unwrap(), "{destructive} runs before the symlink guard");
            assert!(realpath < script.find(destructive).unwrap(), "{destructive} runs before the realpath guard");
        }
        assert!(!script.contains("echo "));
        assert!(!script.contains("dirname"), "command substitution would strip a trailing newline from the parent");
    }

    #[test]
    fn build_discard_remote_git_file_command_escapes_a_single_quote_in_the_path() {
        let script = remote_script(&build_discard_remote_git_file_command("/repo", "it's.txt"));
        assert!(script.contains("rm -f -- 'it'\\''s.txt';"));
    }

    #[test]
    fn validate_discard_path_rejects_escapes_and_git_metadata() {
        for path in ["", "/etc/passwd", "..", "./a.txt", "a/./b", "a/../../b", "a\\..\\b", ".git", ".git/config", ".GIT/HEAD", "sub/.git/config", "git~1/config", ".git./config", ".git /config", "evil\n/file", "a\r/b", "a\tb", "a\u{7f}b", "a//b", "a/", "a\\\\b"] {
            assert!(validate_discard_path(path).is_err(), "{path:?} should be rejected");
        }
    }

    #[test]
    fn validate_discard_path_allows_ordinary_repo_paths() {
        for path in ["a.txt", "app/[id]/page.tsx", "src/.gitignore", ".github/workflows/ci.yml", "dir/.gitkeep", "a..b/c"] {
            assert!(validate_discard_path(path).is_ok(), "{path:?} should be allowed");
        }
    }

    #[test]
    fn unstage_git_file_rejects_paths_that_do_not_name_a_single_repo_entry() {
        let dir = diff_test_repo("unstage-unsafe");
        let folder = dir.to_str().unwrap();
        for path in ["", "../x", "./tracked.txt", "a/./b", "a//b", "/etc/passwd", "a\nb"] {
            assert!(unstage_git_file_blocking(folder, path).is_err(), "{path:?} should be rejected");
        }
        assert!(unstage_git_file_blocking(folder, "tracked.txt").is_ok());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unstage_git_file_treats_a_head_directory_as_absent_and_leaves_its_files_staged() {
        let dir = diff_test_repo("unstage-tree");
        let folder = dir.to_str().unwrap();
        set_test_identity(&dir);
        std::fs::create_dir_all(dir.join("dir")).unwrap();
        std::fs::write(dir.join("dir/file.txt"), "one\n").unwrap();
        commit_all(&dir, "add dir");
        std::fs::write(dir.join("dir/file.txt"), "two\n").unwrap();
        stage_git_file_blocking(folder, "dir/file.txt").unwrap();

        unstage_git_file_blocking(folder, "dir").unwrap();

        assert!(is_staged(folder, "dir/file.txt"));
        assert!(git2::Repository::open(&dir).unwrap().index().unwrap().get_path(Path::new("dir"), 0).is_none());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn git_index_path_joins_normal_components_with_forward_slashes() {
        assert_eq!(git_index_path(Path::new("a/b/c.txt")), "a/b/c.txt");
        assert_eq!(git_index_path(Path::new("./a/b")), "a/b");
        #[cfg(windows)]
        assert_eq!(git_index_path(Path::new("a\\b")), "a/b");
        #[cfg(not(windows))]
        assert_eq!(git_index_path(Path::new("a\\b")), "a\\b");
    }

    #[test]
    fn discard_remote_git_file_inner_rejects_an_invalid_path_before_connecting() {
        let err = discard_remote_git_file_inner("nonexistent-host-for-test", "/repo", ".git/config").unwrap_err();
        assert_eq!(err.code, "git_error");
    }

    #[test]
    fn discard_remote_git_file_returns_err_for_unreachable_host() {
        assert!(run_remote_git("nonexistent-host-for-test", &build_discard_remote_git_file_command("/tmp", "a.txt")).is_err());
    }
}
