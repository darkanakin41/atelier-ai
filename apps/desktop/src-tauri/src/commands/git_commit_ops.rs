// Whole-file stage/unstage only (no hunk-level staging) — see FileDiff.staged
// and stage_git_file/unstage_git_file below.

use crate::commands::fs::rel_escapes;
use crate::commands::git_diff::head_tree;
use crate::commands::git_status::{folder_scope, repo_prefix};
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
    let head_entry = head_tree_entry(&repo, Path::new(&path))?.filter(|entry| entry.kind() != Some(git2::ObjectType::Tree));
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

fn head_tree_entry(repo: &git2::Repository, rel: &Path) -> Result<Option<git2::TreeEntry<'static>>, git2::Error> {
    Ok(head_tree(repo)?.and_then(|tree| tree.get_path(rel).ok()))
}

// Both sides of each staged change touching `prefix`, so a rename found in
// `diff` across the folder boundary is taken whole.
fn staged_paths_touching(diff: &git2::Diff, prefix: &str) -> std::collections::BTreeSet<String> {
    let mut paths = std::collections::BTreeSet::new();
    for delta in diff.deltas() {
        let sides: Vec<String> = [delta.old_file(), delta.new_file()].iter().filter_map(|f| f.path().map(git_index_path)).collect();
        if sides.iter().any(|p| p.starts_with(prefix)) {
            paths.extend(sides);
        }
    }
    paths
}

fn reset_index_path_to_head(repo: &git2::Repository, path: &str, head_entry: Option<&git2::TreeEntry>) -> Result<(), AppError> {
    let mut index = repo.index()?;
    reset_entry_to_head(&mut index, path, head_entry)?;
    index.write()?;
    Ok(())
}

fn reset_entry_to_head(index: &mut git2::Index, path: &str, head_entry: Option<&git2::TreeEntry>) -> Result<(), AppError> {
    index.remove_path(Path::new(path))?;
    if let Some(entry) = head_entry {
        index.add(&head_index_entry(path, entry))?;
    }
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
// In a subfolder workspace only the folder's entries are reset, as
// `git reset -- .` would.
fn unstage_all_git_changes_blocking(folder: &str) -> Result<(), AppError> {
    let repo = git2::Repository::discover(folder)?;
    let prefix = repo_prefix(&repo, Path::new(folder));
    if !prefix.is_empty() {
        let mut index = repo.index()?;
        let head = head_tree(&repo)?;
        let diff = repo.diff_tree_to_index(head.as_ref(), Some(&index), None)?;
        for path in staged_paths_touching(&diff, &prefix) {
            let head_entry = head.as_ref().and_then(|t| t.get_path(Path::new(&path)).ok());
            reset_entry_to_head(&mut index, &path, head_entry.as_ref())?;
        }
        index.write()?;
        return Ok(());
    }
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

// Enters `folder` and sets `$prefix` to its repo prefix (empty at the root).
fn remote_folder_prefix_script(folder: &str) -> String {
    format!("cd -- {} && prefix=$(git rev-parse --show-prefix) || exit 1;", remote_path_arg(folder))
}

fn build_unstage_all_remote_command(folder: &str) -> String {
    let script = format!("{} if [ -z \"$prefix\" ]; then git reset -q; else git reset -q -- .; fi", remote_folder_prefix_script(folder));
    format!("bash -c {}", shell_quote(&script))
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
    let head_blob = head_tree_entry(&repo, rel)?.filter(|entry| entry.kind() == Some(git2::ObjectType::Blob));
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
// commit through keeps the CLI and in-app behavior aligned. In a subfolder
// workspace only the folder's staged changes are committed.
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
    let head = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let prefix = repo_prefix(&repo, Path::new(folder));
    let tree_id = if prefix.is_empty() {
        let tree_id = index.write_tree()?;
        let nothing_staged = match &head {
            Some(parent) => parent.tree_id() == tree_id,
            None => index.len() == 0,
        };
        if nothing_staged {
            return Err(AppError::git("Nothing staged to commit"));
        }
        tree_id
    } else {
        let parent_tree = head.as_ref().map(git2::Commit::tree).transpose()?;
        folder_commit_tree(&repo, &index, parent_tree.as_ref(), &prefix)?
    };
    let tree = repo.find_tree(tree_id)?;
    let sig = repo.signature()?;
    let message = build_commit_message(summary, body);
    let parents: Vec<&git2::Commit> = head.iter().collect();
    repo.commit(Some("HEAD"), &sig, &sig, &message, &tree, &parents)?;
    Ok(())
}

// HEAD's tree with the folder's staged changes applied, written from a scratch
// in-memory index. The real index needs no update: its in-folder entries match
// the new HEAD, and changes staged outside the folder stay staged.
fn folder_commit_tree(repo: &git2::Repository, index: &git2::Index, head: Option<&git2::Tree>, prefix: &str) -> Result<git2::Oid, AppError> {
    if index.has_conflicts() {
        return Err(AppError::git("The index has unresolved conflicts — resolve them before committing"));
    }
    let mut diff = repo.diff_tree_to_index(head, Some(index), None)?;
    diff.find_similar(Some(git2::DiffFindOptions::new().renames(true)))?;
    let paths = staged_paths_touching(&diff, prefix);
    if paths.is_empty() {
        return Err(AppError::git("Nothing staged in this folder to commit"));
    }
    let mut folder_index = git2::Index::new()?;
    if let Some(tree) = head {
        folder_index.read_tree(tree)?;
    }
    for path in &paths {
        folder_index.remove_path(Path::new(path))?;
        if let Some(entry) = index.get_path(Path::new(path), 0) {
            folder_index.add(&entry)?;
        }
    }
    Ok(folder_index.write_tree_to(repo)?)
}

#[tauri::command]
pub async fn commit_git_changes(folder: String, summary: String, body: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || commit_git_changes_blocking(&folder, &summary, body.as_deref()))
        .await
        .map_err(AppError::io)?
}

// At the repo root this is a plain `git commit`. In a subfolder it commits a
// scratch index (`GIT_INDEX_FILE`) built from HEAD plus the folder's staged
// changes, both sides of a rename across the folder boundary included, like
// `folder_commit_tree`. `git commit -- .` can't do this: it commits the
// paths' working-tree state, unstaged edits included. Going through
// `git commit` itself keeps hooks, signing and the reflog unchanged; as with
// `git commit --only`, every path the commit changed (hook re-stages
// included) is then copied from the scratch index back into the real one.
// `entries` keeps only exact-path `ls-files` records, since even a literal
// pathspec also matches a directory's contents: one batched `ls-files`
// filtered through an associative array, or one call per path on bash < 4
// (macOS's 3.2). Any failure aborts, so a missed lookup can never turn into
// a committed deletion. Given a null object id as `$2`, it also emits a
// removal record for each path with no entry, so the copy-back is a single
// `--index-info` write that either fully lands or leaves the index alone.
fn build_remote_commit_command(folder: &str, summary: &str, body: Option<&str>) -> String {
    let message = shell_quote(&build_commit_message(summary, body));
    let in_progress = shell_quote("Repository has an in-progress merge, rebase, or cherry-pick — finish it in the terminal");
    let conflicts = shell_quote("The index has unresolved conflicts — resolve them before committing");
    let nothing = shell_quote("Nothing staged in this folder to commit");
    let sync_failed = shell_quote("The commit was created, but updating the index afterwards failed — check git status in the terminal");
    let script = format!(
        "{enter} \
         if [ -z \"$prefix\" ]; then exec git commit -m {message}; fi; \
         cd -- \"$(git rev-parse --show-toplevel)\" || exit 1; \
         for s in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD rebase-merge rebase-apply; do \
         if [ -e \"$(git rev-parse --git-path \"$s\")\" ]; then printf '%s\\n' {in_progress} >&2; exit 1; fi; done; \
         if [ -n \"$(git ls-files -u)\" ]; then printf '%s\\n' {conflicts} >&2; exit 1; fi; \
         entries() {{ if [ \"${{BASH_VERSINFO[0]}}\" -ge 4 ]; then declare -A want=() found=(); \
         while IFS= read -r -d '' p; do want[\"$p\"]=1; done < \"$1\"; \
         xargs -0 env GIT_LITERAL_PATHSPECS=1 git ls-files -s -z -- < \"$1\" > \"$tmp/ls\" || return 1; \
         while IFS= read -r -d '' e; do k=${{e#*\t}}; if [ -n \"${{want[\"$k\"]+x}}\" ]; then printf '%s\\0' \"$e\"; found[\"$k\"]=1; fi; done < \"$tmp/ls\"; \
         if [ -n \"$2\" ]; then for k in \"${{!want[@]}}\"; do if [ -z \"${{found[\"$k\"]+x}}\" ]; then printf '0 %s\t%s\\0' \"$2\" \"$k\"; fi; done; fi; \
         else while IFS= read -r -d '' p; do GIT_LITERAL_PATHSPECS=1 git ls-files -s -z -- \"$p\" > \"$tmp/ls\" || return 1; hit=; \
         while IFS= read -r -d '' e; do if [ \"${{e#*\t}}\" = \"$p\" ]; then printf '%s\\0' \"$e\"; hit=1; fi; done < \"$tmp/ls\"; \
         if [ -z \"$hit\" ] && [ -n \"$2\" ]; then printf '0 %s\t%s\\0' \"$2\" \"$p\"; fi; \
         done < \"$1\"; fi; }}; \
         sync_failed() {{ printf '%s\\n' {sync_failed} >&2; exit 1; }}; \
         tmp=$(mktemp -d) || exit 1; trap 'rm -rf -- \"$tmp\"' EXIT; \
         git diff --cached -M --name-status -z > \"$tmp/changes\" || exit 1; \
         while IFS= read -r -d '' st && IFS= read -r -d '' a; do b=$a; \
         case $st in R*) IFS= read -r -d '' b;; esac; \
         case $a in \"$prefix\"*) ;; *) case $b in \"$prefix\"*) ;; *) continue;; esac;; esac; \
         printf '%s\\0%s\\0' \"$a\" \"$b\"; done < \"$tmp/changes\" > \"$tmp/paths\"; \
         if [ ! -s \"$tmp/paths\" ]; then printf '%s\\n' {nothing} >&2; exit 1; fi; \
         entries \"$tmp/paths\" > \"$tmp/entries\" || exit 1; \
         export GIT_INDEX_FILE=\"$tmp/index\"; \
         if git rev-parse -q --verify HEAD >/dev/null; then git read-tree HEAD || exit 1; fi; \
         git update-index -z --force-remove --stdin < \"$tmp/paths\" && \
         git update-index -z --index-info < \"$tmp/entries\" && git commit -q -m {message} || exit 1; \
         git diff-tree --root -r -z --name-only --no-commit-id HEAD > \"$tmp/committed\" && \
         zero=$(git rev-parse HEAD | sed 's/./0/g') && \
         entries \"$tmp/committed\" \"$zero\" > \"$tmp/synced\" || sync_failed; unset GIT_INDEX_FILE; \
         git update-index -z --index-info < \"$tmp/synced\" || sync_failed",
        enter = remote_folder_prefix_script(folder),
    );
    format!("bash -c {}", shell_quote(&script))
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
    use crate::commands::git_test_support::{commit_test_files, diff_test_repo, disable_autocrlf, glob_folder_cases, glob_folder_repo, set_test_identity, unique_test_dir};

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
        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "unstaged").unwrap().files;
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
        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        let entry = diffs.iter().find(|f| f.path == "new_file.txt").unwrap();
        assert_eq!(entry.status, "?");
        assert!(!entry.staged);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn stage_git_file_blocking_errors_on_a_non_repo() {
        let dir = unique_test_dir("stage-non-repo");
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

    fn head_blob(dir: &Path, path: &str) -> Option<String> {
        let repo = git2::Repository::open(dir).unwrap();
        let tree = repo.head().ok()?.peel_to_tree().ok()?;
        let blob = tree.get_path(Path::new(path)).ok()?.to_object(&repo).ok()?.peel_to_blob().ok()?;
        Some(String::from_utf8_lossy(blob.content()).into_owned())
    }

    // `apps/web/a.txt` modified and `apps/web/gone.txt` deleted inside the
    // folder, `other/b.txt` modified outside it — all staged.
    fn subfolder_commit_repo(tag: &str) -> (std::path::PathBuf, String) {
        let dir = diff_test_repo(tag);
        set_test_identity(&dir);
        commit_test_files(&dir, &[("apps/web/a.txt", "a1\n"), ("apps/web/gone.txt", "gone\n"), ("other/b.txt", "b1\n")]);
        std::fs::write(dir.join("apps/web/a.txt"), "a2\n").unwrap();
        std::fs::write(dir.join("other/b.txt"), "b2\n").unwrap();
        std::fs::remove_file(dir.join("apps/web/gone.txt")).unwrap();
        let root = dir.to_str().unwrap().to_string();
        for path in ["apps/web/a.txt", "apps/web/gone.txt", "other/b.txt"] {
            stage_git_file_blocking(&root, path).unwrap();
        }
        (dir, root)
    }

    fn assert_subfolder_commit(dir: &Path, root: &str, message: &str) {
        let repo = git2::Repository::open(dir).unwrap();
        assert_eq!(repo.head().unwrap().peel_to_commit().unwrap().message().map(str::trim_end), Some(message));
        assert_eq!(head_blob(dir, "apps/web/a.txt").as_deref(), Some("a2\n"));
        assert_eq!(head_blob(dir, "apps/web/gone.txt"), None);
        assert_eq!(head_blob(dir, "other/b.txt").as_deref(), Some("b1\n"));
        assert!(!is_staged(root, "apps/web/a.txt"));
        assert!(!is_staged(root, "apps/web/gone.txt"));
        assert!(is_staged(root, "other/b.txt"));
    }

    fn assert_subfolder_unstaged(root: &str) {
        assert!(!is_staged(root, "apps/web/a.txt"));
        assert!(!is_staged(root, "apps/web/gone.txt"));
        assert!(is_staged(root, "other/b.txt"));
    }

    fn move_out_repo(tag: &str) -> (std::path::PathBuf, String) {
        let dir = diff_test_repo(tag);
        set_test_identity(&dir);
        commit_test_files(&dir, &[("apps/web/page.txt", "a file that moves out of the folder\n")]);
        std::fs::rename(dir.join("apps/web/page.txt"), dir.join("moved.txt")).unwrap();
        let root = dir.to_str().unwrap().to_string();
        stage_git_file_blocking(&root, "apps/web/page.txt").unwrap();
        stage_git_file_blocking(&root, "moved.txt").unwrap();
        (dir, root)
    }

    fn assert_move_out_committed(dir: &Path, root: &str) {
        assert_eq!(head_blob(dir, "apps/web/page.txt"), None);
        assert_eq!(head_blob(dir, "moved.txt").as_deref(), Some("a file that moves out of the folder\n"));
        assert!(!is_staged(root, "moved.txt"));
    }

    #[test]
    fn commit_git_changes_in_a_subfolder_commits_only_the_folder_and_keeps_the_rest_staged() {
        let (dir, root) = subfolder_commit_repo("commit-subfolder");

        commit_git_changes_blocking(dir.join("apps/web").to_str().unwrap(), "Web change", None).unwrap();

        assert_subfolder_commit(&dir, &root, "Web change");
        assert_eq!(std::fs::read_to_string(dir.join("other/b.txt")).unwrap(), "b2\n");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_git_changes_at_the_repo_root_still_commits_every_staged_change() {
        let (dir, root) = subfolder_commit_repo("commit-root-whole-index");

        commit_git_changes_blocking(&root, "Everything", None).unwrap();

        assert_eq!(head_blob(&dir, "apps/web/a.txt").as_deref(), Some("a2\n"));
        assert_eq!(head_blob(&dir, "other/b.txt").as_deref(), Some("b2\n"));
        assert!(!is_staged(&root, "other/b.txt"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_git_changes_in_a_subfolder_errors_when_nothing_is_staged_there() {
        let dir = diff_test_repo("commit-subfolder-nothing");
        set_test_identity(&dir);
        commit_test_files(&dir, &[("apps/web/a.txt", "a\n"), ("other/b.txt", "b\n")]);
        std::fs::write(dir.join("apps/web/a.txt"), "unstaged\n").unwrap();
        std::fs::write(dir.join("other/b.txt"), "b2\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "other/b.txt").unwrap();
        let head = git2::Repository::open(&dir).unwrap().head().unwrap().target();

        let err = commit_git_changes_blocking(dir.join("apps/web").to_str().unwrap(), "msg", None).unwrap_err();

        assert!(format!("{err:?}").contains("Nothing staged in this folder"), "{err:?}");
        assert_eq!(git2::Repository::open(&dir).unwrap().head().unwrap().target(), head);
        assert!(is_staged(dir.to_str().unwrap(), "other/b.txt"));
        std::fs::remove_dir_all(&dir).ok();
    }

    // An unborn branch with `apps/web/a.txt` and `other/b.txt` staged.
    fn unborn_subfolder_repo(tag: &str) -> (std::path::PathBuf, String) {
        let dir = unique_test_dir(tag);
        std::fs::create_dir_all(dir.join("apps/web")).unwrap();
        std::fs::create_dir_all(dir.join("other")).unwrap();
        git2::Repository::init(&dir).unwrap();
        set_test_identity(&dir);
        std::fs::write(dir.join("apps/web/a.txt"), "a\n").unwrap();
        std::fs::write(dir.join("other/b.txt"), "b\n").unwrap();
        let root = dir.to_str().unwrap().to_string();
        stage_git_file_blocking(&root, "apps/web/a.txt").unwrap();
        stage_git_file_blocking(&root, "other/b.txt").unwrap();
        (dir, root)
    }

    fn assert_unborn_folder_committed(dir: &Path, root: &str) {
        let repo = git2::Repository::open(dir).unwrap();
        assert_eq!(repo.head().unwrap().peel_to_commit().unwrap().parent_count(), 0);
        assert_eq!(head_blob(dir, "apps/web/a.txt").as_deref(), Some("a\n"));
        assert_eq!(head_blob(dir, "other/b.txt"), None);
        assert!(is_staged(root, "other/b.txt"));
        assert!(!is_staged(root, "apps/web/a.txt"));
    }

    #[test]
    fn commit_git_changes_in_a_subfolder_makes_the_first_commit_of_an_unborn_branch() {
        let (dir, root) = unborn_subfolder_repo("commit-subfolder-unborn");

        commit_git_changes_blocking(dir.join("apps/web").to_str().unwrap(), "First", None).unwrap();

        assert_unborn_folder_committed(&dir, &root);
        std::fs::remove_dir_all(&dir).ok();
    }

    // The Diff tab shows a move out of the folder as one staged rename row, so
    // committing it takes both halves rather than leaving the file gone from
    // HEAD with its new copy still staged.
    #[test]
    fn commit_git_changes_in_a_subfolder_takes_a_rename_out_of_the_folder_whole() {
        let (dir, root) = move_out_repo("commit-subfolder-move-out");

        commit_git_changes_blocking(dir.join("apps/web").to_str().unwrap(), "Move", None).unwrap();

        assert_move_out_committed(&dir, &root);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_git_changes_in_a_glob_named_subfolder_matches_it_literally() {
        for (folder, siblings) in glob_folder_cases() {
            let dir = glob_folder_repo(folder, &siblings);
            set_test_identity(&dir);
            let root = dir.to_str().unwrap();
            stage_all_git_changes_blocking(root).unwrap();

            commit_git_changes_blocking(dir.join(folder).to_str().unwrap(), "Folder only", None).unwrap();

            assert_eq!(head_blob(&dir, &format!("{folder}/page.txt")).as_deref(), Some("two\n"), "{folder}");
            for sibling in &siblings {
                let page = format!("{sibling}/page.txt");
                assert_eq!(head_blob(&dir, &page).as_deref(), Some("one\n"), "{sibling}");
                assert!(is_staged(root, &page), "{sibling}");
            }
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    // Stages a three-way conflict on `other/b.txt`, outside the folder, with no
    // merge in progress.
    fn stage_outside_conflict(dir: &Path) {
        let repo = git2::Repository::open(dir).unwrap();
        let mut index = repo.index().unwrap();
        let path = "other/b.txt";
        index.remove_path(Path::new(path)).unwrap();
        for stage in 1..=3u16 {
            let id = repo.blob(format!("side {stage}\n").as_bytes()).unwrap();
            index
                .add(&git2::IndexEntry {
                    ctime: git2::IndexTime::new(0, 0),
                    mtime: git2::IndexTime::new(0, 0),
                    dev: 0,
                    ino: 0,
                    mode: 0o100644,
                    uid: 0,
                    gid: 0,
                    file_size: 0,
                    id,
                    flags: path.len() as u16 | (stage << 12),
                    flags_extended: 0,
                    path: path.as_bytes().to_vec(),
                })
                .unwrap();
        }
        index.write().unwrap();
        assert!(index.has_conflicts());
    }

    fn head_id(dir: &Path) -> Option<git2::Oid> {
        git2::Repository::open(dir).unwrap().head().unwrap().target()
    }

    #[test]
    fn commit_git_changes_in_a_subfolder_refuses_any_conflicted_index_entry() {
        let (dir, _) = subfolder_commit_repo("commit-subfolder-conflict");
        stage_outside_conflict(&dir);
        let head = head_id(&dir);

        let err = commit_git_changes_blocking(dir.join("apps/web").to_str().unwrap(), "msg", None).unwrap_err();

        assert!(format!("{err:?}").contains("unresolved conflicts"), "{err:?}");
        assert_eq!(head_id(&dir), head);
        std::fs::remove_dir_all(&dir).ok();
    }

    // `lib` (a file) moves into the folder while a new `lib/x.txt` is staged
    // outside it, so the moved path names a directory in the index.
    fn file_becomes_dir_repo(tag: &str) -> (std::path::PathBuf, String) {
        let dir = diff_test_repo(tag);
        set_test_identity(&dir);
        commit_test_files(&dir, &[("lib", "a file named lib\n"), ("apps/web/keep.txt", "keep\n")]);
        std::fs::rename(dir.join("lib"), dir.join("apps/web/lib")).unwrap();
        std::fs::create_dir_all(dir.join("lib")).unwrap();
        std::fs::write(dir.join("lib/x.txt"), "outside\n").unwrap();
        let root = dir.to_str().unwrap().to_string();
        let repo = git2::Repository::open(&dir).unwrap();
        let mut index = repo.index().unwrap();
        index.remove_path(Path::new("lib")).unwrap();
        index.add_path(Path::new("apps/web/lib")).unwrap();
        index.add_path(Path::new("lib/x.txt")).unwrap();
        index.write().unwrap();
        (dir, root)
    }

    fn assert_file_moved_in_without_the_new_dir(dir: &Path, root: &str) {
        assert_eq!(head_blob(dir, "apps/web/lib").as_deref(), Some("a file named lib\n"));
        assert_eq!(head_blob(dir, "lib"), None);
        assert_eq!(head_blob(dir, "lib/x.txt"), None);
        assert!(is_staged(root, "lib/x.txt"));
    }

    #[test]
    fn commit_git_changes_in_a_subfolder_takes_a_moved_path_exactly_not_as_a_directory() {
        let (dir, root) = file_becomes_dir_repo("commit-subfolder-file-to-dir");

        commit_git_changes_blocking(dir.join("apps/web").to_str().unwrap(), "Move lib", None).unwrap();

        assert_file_moved_in_without_the_new_dir(&dir, &root);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unstage_all_git_changes_in_a_subfolder_on_an_unborn_branch_keeps_the_rest_staged() {
        let (dir, root) = unborn_subfolder_repo("unstage-all-subfolder-unborn");

        unstage_all_git_changes_blocking(dir.join("apps/web").to_str().unwrap()).unwrap();

        assert!(!is_staged(&root, "apps/web/a.txt"));
        assert!(is_staged(&root, "other/b.txt"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unstage_all_git_changes_in_a_subfolder_resets_only_the_folder_half_of_a_rename() {
        let (dir, root) = move_out_repo("unstage-all-subfolder-move-out");

        unstage_all_git_changes_blocking(dir.join("apps/web").to_str().unwrap()).unwrap();

        let index = git2::Repository::open(&dir).unwrap().index().unwrap();
        assert!(index.get_path(Path::new("apps/web/page.txt"), 0).is_some());
        assert!(index.get_path(Path::new("moved.txt"), 0).is_some());
        assert!(is_staged(&root, "moved.txt"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unstage_all_git_changes_in_a_subfolder_leaves_the_rest_of_the_repo_staged() {
        let (dir, root) = subfolder_commit_repo("unstage-all-subfolder");

        unstage_all_git_changes_blocking(dir.join("apps/web").to_str().unwrap()).unwrap();

        assert_subfolder_unstaged(&root);
        assert_eq!(std::fs::read_to_string(dir.join("apps/web/a.txt")).unwrap(), "a2\n");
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
    fn build_remote_commit_command_runs_a_plain_commit_at_the_repo_root() {
        let script = remote_script(&build_remote_commit_command("~/repo", "Fix bug", None));
        assert!(script.starts_with("cd -- \"$HOME\"/'repo' && prefix=$(git rev-parse --show-prefix) || exit 1; if [ -z \"$prefix\" ]; then exec git commit -m 'Fix bug'; fi;"));
    }

    #[test]
    fn build_remote_commit_command_commits_a_scratch_index_in_a_subfolder_never_the_pathspec_form() {
        let script = remote_script(&build_remote_commit_command("/repo", "Fix bug", Some("Details here")));
        assert!(script.contains("export GIT_INDEX_FILE=\"$tmp/index\""));
        assert!(script.contains("git commit -q -m 'Fix bug\n\nDetails here'"));
        assert!(!script.contains("commit -- ."));
        assert!(!script.contains("--only"));
    }

    fn remote_commit_shell() -> Option<std::path::PathBuf> {
        let shell = guard_shell();
        if shell.is_none() {
            eprintln!("skipping: no bash available");
        }
        shell
    }

    fn run_remote_command(shell: &Path, cmd: &str) -> std::process::Output {
        std::process::Command::new(shell).arg("-c").arg(cmd).output().unwrap()
    }

    fn slash_path(path: &Path) -> String {
        path.to_str().unwrap().replace('\\', "/")
    }

    #[test]
    fn remote_commit_in_a_subfolder_commits_only_the_folder_and_keeps_the_rest_staged() {
        let Some(shell) = remote_commit_shell() else { return };
        let (dir, root) = subfolder_commit_repo("remote-commit-subfolder");
        let folder = slash_path(&dir.join("apps/web"));

        let output = run_remote_command(&shell, &build_remote_commit_command(&folder, "Web's change", None));

        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_subfolder_commit(&dir, &root, "Web's change");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_commit_in_a_subfolder_makes_the_first_commit_of_an_unborn_branch() {
        let Some(shell) = remote_commit_shell() else { return };
        let (dir, root) = unborn_subfolder_repo("remote-commit-subfolder-unborn");

        let output = run_remote_command(&shell, &build_remote_commit_command(&slash_path(&dir.join("apps/web")), "First", None));

        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_unborn_folder_committed(&dir, &root);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_commit_at_the_repo_root_still_commits_every_staged_change() {
        let Some(shell) = remote_commit_shell() else { return };
        let (dir, root) = subfolder_commit_repo("remote-commit-root");

        let output = run_remote_command(&shell, &build_remote_commit_command(&slash_path(&dir), "Everything", None));

        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_eq!(head_blob(&dir, "apps/web/a.txt").as_deref(), Some("a2\n"));
        assert_eq!(head_blob(&dir, "other/b.txt").as_deref(), Some("b2\n"));
        assert!(!is_staged(&root, "other/b.txt"));
        std::fs::remove_dir_all(&dir).ok();
    }

    fn commit_remotely(shell: &Path, dir: &Path, message: &str) -> std::process::Output {
        run_remote_command(shell, &build_remote_commit_command(&slash_path(&dir.join("apps/web")), message, None))
    }

    const BATCHED_LOOKUP: &str = "\"${BASH_VERSINFO[0]}\" -ge 4";

    // The same command forced onto the per-path lookup bash < 4 takes.
    fn per_path_lookup(cmd: &str) -> String {
        assert!(cmd.contains(BATCHED_LOOKUP));
        cmd.replace(BATCHED_LOOKUP, "\"${BASH_VERSINFO[0]}\" -ge 99")
    }

    fn install_hook(dir: &Path, body: &str) {
        let hook = dir.join(".git/hooks/pre-commit");
        std::fs::write(&hook, format!("#!/bin/sh\n{body}\n")).unwrap();
        #[cfg(unix)]
        std::fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }

    #[test]
    fn remote_commit_in_a_subfolder_works_with_either_index_lookup() {
        let Some(shell) = remote_commit_shell() else { return };
        for per_path in [false, true] {
            let (dir, root) = subfolder_commit_repo("remote-commit-lookup");
            install_hook(&dir, "printf 'hooked\\n' > apps/web/a.txt && git add apps/web/a.txt");
            let cmd = build_remote_commit_command(&slash_path(&dir.join("apps/web")), "Web change", None);
            let cmd = if per_path { per_path_lookup(&cmd) } else { cmd };

            let output = run_remote_command(&shell, &cmd);

            assert!(output.status.success(), "per_path={per_path}: {}", String::from_utf8_lossy(&output.stderr));
            assert_eq!(head_blob(&dir, "apps/web/a.txt").as_deref(), Some("hooked\n"), "per_path={per_path}");
            assert_eq!(head_blob(&dir, "apps/web/gone.txt"), None, "per_path={per_path}");
            assert_eq!(head_blob(&dir, "other/b.txt").as_deref(), Some("b1\n"), "per_path={per_path}");
            assert!(git_statuses(&root).unwrap().by_path.get("apps/web/a.txt").is_none(), "per_path={per_path}");
            assert!(is_staged(&root, "other/b.txt"), "per_path={per_path}");
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn remote_commit_in_a_glob_named_subfolder_matches_it_literally() {
        let Some(shell) = remote_commit_shell() else { return };
        for (folder, siblings) in glob_folder_cases() {
            let dir = glob_folder_repo(folder, &siblings);
            set_test_identity(&dir);
            let root = dir.to_str().unwrap();
            stage_all_git_changes_blocking(root).unwrap();

            let output = run_remote_command(&shell, &build_remote_commit_command(&slash_path(&dir.join(folder)), "Folder only", None));

            assert!(output.status.success(), "{folder}: {}", String::from_utf8_lossy(&output.stderr));
            assert_eq!(head_blob(&dir, &format!("{folder}/page.txt")).as_deref(), Some("two\n"), "{folder}");
            assert_eq!(head_blob(&dir, &format!("{folder}/gone.txt")), None, "{folder}");
            for sibling in &siblings {
                let page = format!("{sibling}/page.txt");
                assert_eq!(head_blob(&dir, &page).as_deref(), Some("one\n"), "{sibling}");
                assert!(is_staged(root, &page), "{sibling}");
            }
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    // A `git` shim that fails the real index's `--index-info` write: the
    // commit lands, the copy-back doesn't, and the real index must be untouched
    // rather than left with the committed paths staged as deletions.
    #[test]
    fn remote_commit_in_a_subfolder_leaves_the_index_untouched_when_the_copy_back_fails() {
        let Some(shell) = remote_commit_shell() else { return };
        for per_path in [false, true] {
            let (dir, root) = subfolder_commit_repo("remote-commit-copy-back-fails");
            let shim = unique_test_dir("git-shim");
            std::fs::write(
                shim.join("git"),
                "#!/bin/sh\ncase \" $* \" in *\" --index-info \"*) if [ -z \"$GIT_INDEX_FILE\" ]; then exit 1; fi;; esac\nexec \"$REAL_GIT\" \"$@\"\n",
            )
            .unwrap();
            #[cfg(unix)]
            std::fs::set_permissions(shim.join("git"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
            let head = head_id(&dir);
            let index_before = std::fs::read(dir.join(".git/index")).unwrap();
            let cmd = build_remote_commit_command(&slash_path(&dir.join("apps/web")), "Synced?", None);
            let cmd = if per_path { per_path_lookup(&cmd) } else { cmd };
            let shimmed = format!(
                "export REAL_GIT=\"$(command -v git)\" && export PATH=\"$(cd -- {} && pwd):$PATH\" && {cmd}",
                shell_quote(&slash_path(&shim))
            );

            let output = run_remote_command(&shell, &shimmed);

            assert!(!output.status.success(), "per_path={per_path}");
            assert!(String::from_utf8_lossy(&output.stderr).contains("The commit was created"), "per_path={per_path}");
            assert_ne!(head_id(&dir), head, "per_path={per_path}");
            assert_eq!(std::fs::read(dir.join(".git/index")).unwrap(), index_before, "per_path={per_path}");
            assert!(is_staged(&root, "other/b.txt"), "per_path={per_path}");
            std::fs::remove_dir_all(&dir).ok();
            std::fs::remove_dir_all(&shim).ok();
        }
    }

    #[test]
    fn remote_commit_in_a_subfolder_leaves_head_and_index_alone_when_a_hook_rejects() {
        let Some(shell) = remote_commit_shell() else { return };
        let (dir, root) = subfolder_commit_repo("remote-commit-hook-rejects");
        install_hook(&dir, "exit 1");
        let head = head_id(&dir);
        let index_before = std::fs::read(dir.join(".git/index")).unwrap();

        let output = commit_remotely(&shell, &dir, "Rejected");

        assert!(!output.status.success());
        assert!(!String::from_utf8_lossy(&output.stderr).contains("commit was created"));
        assert_eq!(head_id(&dir), head);
        assert_eq!(std::fs::read(dir.join(".git/index")).unwrap(), index_before);
        assert!(is_staged(&root, "apps/web/a.txt"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_commit_in_a_subfolder_takes_a_moved_path_exactly_not_as_a_directory() {
        let Some(shell) = remote_commit_shell() else { return };
        for per_path in [false, true] {
            let (dir, root) = file_becomes_dir_repo("remote-commit-file-to-dir");
            let cmd = build_remote_commit_command(&slash_path(&dir.join("apps/web")), "Move lib", None);
            let cmd = if per_path { per_path_lookup(&cmd) } else { cmd };

            let output = run_remote_command(&shell, &cmd);

            assert!(output.status.success(), "per_path={per_path}: {}", String::from_utf8_lossy(&output.stderr));
            assert_file_moved_in_without_the_new_dir(&dir, &root);
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn remote_commit_in_a_subfolder_refuses_a_repo_mid_merge() {
        let Some(shell) = remote_commit_shell() else { return };
        let (dir, _) = subfolder_commit_repo("remote-commit-mid-merge");
        let head = head_id(&dir);
        std::fs::write(dir.join(".git/MERGE_HEAD"), format!("{}\n", head.unwrap())).unwrap();

        let output = commit_remotely(&shell, &dir, "Blocked");

        assert!(!output.status.success());
        assert!(String::from_utf8_lossy(&output.stderr).contains("in-progress merge"));
        assert_eq!(head_id(&dir), head);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_commit_in_a_subfolder_refuses_any_conflicted_index_entry() {
        let Some(shell) = remote_commit_shell() else { return };
        let (dir, _) = subfolder_commit_repo("remote-commit-conflict");
        stage_outside_conflict(&dir);
        let head = head_id(&dir);

        let output = commit_remotely(&shell, &dir, "Blocked");

        assert!(!output.status.success());
        assert!(String::from_utf8_lossy(&output.stderr).contains("unresolved conflicts"));
        assert_eq!(head_id(&dir), head);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_commit_in_a_subfolder_errors_when_nothing_is_staged_there() {
        let Some(shell) = remote_commit_shell() else { return };
        let dir = diff_test_repo("remote-commit-nothing");
        set_test_identity(&dir);
        commit_test_files(&dir, &[("apps/web/a.txt", "a\n"), ("other/b.txt", "b\n")]);
        std::fs::write(dir.join("other/b.txt"), "b2\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "other/b.txt").unwrap();
        let head = git2::Repository::open(&dir).unwrap().head().unwrap().target();

        let output = run_remote_command(&shell, &build_remote_commit_command(&slash_path(&dir.join("apps/web")), "msg", None));

        assert!(!output.status.success());
        assert!(String::from_utf8_lossy(&output.stderr).contains("Nothing staged in this folder to commit"));
        assert_eq!(git2::Repository::open(&dir).unwrap().head().unwrap().target(), head);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_commit_in_a_subfolder_takes_a_rename_out_of_the_folder_whole() {
        let Some(shell) = remote_commit_shell() else { return };
        let (dir, root) = move_out_repo("remote-commit-move-out");

        let output = run_remote_command(&shell, &build_remote_commit_command(&slash_path(&dir.join("apps/web")), "Move", None));

        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_move_out_committed(&dir, &root);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_unstage_all_in_a_subfolder_leaves_the_rest_of_the_repo_staged() {
        let Some(shell) = remote_commit_shell() else { return };
        let (dir, root) = subfolder_commit_repo("remote-unstage-subfolder");

        let output = run_remote_command(&shell, &build_unstage_all_remote_command(&slash_path(&dir.join("apps/web"))));

        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_subfolder_unstaged(&root);
        std::fs::remove_dir_all(&dir).ok();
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

    #[test]
    fn stage_all_git_changes_matches_a_folder_with_glob_characters_literally() {
        for (folder, siblings) in glob_folder_cases() {
            let dir = glob_folder_repo(folder, &siblings);
            let root = dir.to_str().unwrap();

            stage_all_git_changes_blocking(dir.join(folder).to_str().unwrap()).unwrap();

            for file in ["page.txt", "new.txt", "gone.txt"] {
                assert!(is_staged(root, &format!("{folder}/{file}")), "{folder:?}/{file}");
            }
            for sibling in &siblings {
                for file in ["page.txt", "new.txt"] {
                    assert!(!is_staged(root, &format!("{sibling}/{file}")), "{folder:?}: {sibling}/{file}");
                }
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
        let dir = unique_test_dir("unstage-all-unborn");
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
        assert!(read_git_diff_blocking(folder, "all").unwrap().files.is_empty());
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
        assert!(read_git_diff_blocking(folder, "all").unwrap().files.is_empty());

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
    fn build_unstage_all_remote_command_resets_the_whole_index_only_at_the_repo_root() {
        assert_eq!(
            remote_script(&build_unstage_all_remote_command("~/repo")),
            "cd -- \"$HOME\"/'repo' && prefix=$(git rev-parse --show-prefix) || exit 1; if [ -z \"$prefix\" ]; then git reset -q; else git reset -q -- .; fi"
        );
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
