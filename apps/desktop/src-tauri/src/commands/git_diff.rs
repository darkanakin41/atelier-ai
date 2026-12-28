use crate::commands::git_backend::{discover_repo, if_exists, read_remote_git, remote_git_output, remote_git_text};
use crate::commands::git_status::{folder_scope, git_statuses, record_path_status, PathStatus};
use crate::commands::ssh::{remote_path_arg, shell_quote};
use crate::AppError;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;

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
// commit is *not* a root commit — that case is an error rather than being
// silently mistaken for one, which would otherwise render every file in the
// repo as newly added.
fn read_git_commit_diff_blocking(folder: &str, hash: &str) -> Result<Vec<FileDiff>, AppError> {
    let Some(repo) = discover_repo(folder)? else { return Ok(vec![]) };
    let commit = repo.find_commit(git2::Oid::from_str(hash)?)?;
    let tree = commit.tree()?;
    let parent_tree = if commit.parent_count() == 0 { None } else { Some(commit.parent(0)?.tree()?) };
    let diff = repo.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), None)?;
    Ok(diff_to_file_diffs(&diff, None, |delta| {
        let path = file_path(delta.new_file()).or_else(|| file_path(delta.old_file())).unwrap_or_default();
        Some((path, delta_status_char(delta.status()).to_string()))
    })?)
}

#[tauri::command]
pub async fn read_git_commit_diff(folder: String, hash: String) -> Result<Vec<FileDiff>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_git_commit_diff_blocking(&folder, &hash))
        .await
        .map_err(AppError::io)?
}

// What `parse_git_diff_text` expects, whatever the host's git config says.
pub(crate) const DIFF_TEXT_ARGS: &str =
    "--no-color --no-ext-diff --no-textconv --submodule=short --src-prefix=a/ --dst-prefix=b/ -M -U3";
// Settings with no option, or only one that git before 2.28 rejects.
pub(crate) const DIFF_CONFIG: &str = "-c diff.relative=false -c diff.suppressBlankEmpty=false \
     -c log.diffMerges=separate -c log.showRoot=true";

// `-m --first-parent` matches the local git2 path's `commit.parent(0)`: without
// it, plain `git show` prints no diff at all for a merge commit, so a merge
// commit would show content locally but "No changes" remotely.
fn build_remote_commit_diff_command(folder: &str, hash: &str) -> String {
    format!(
        "git -C {} {DIFF_CONFIG} show {DIFF_TEXT_ARGS} --format= -m --first-parent --end-of-options {}",
        remote_path_arg(folder),
        shell_quote(hash),
    )
}

fn read_remote_git_commit_diff_inner(host: &str, folder: &str, hash: &str) -> Result<Vec<FileDiff>, AppError> {
    let diff_text = read_remote_git(host, folder, &build_remote_commit_diff_command(folder, hash))?;
    Ok(parse_git_diff_text(&diff_text))
}

#[tauri::command]
pub async fn read_remote_git_commit_diff(host: String, folder: String, hash: String) -> Result<Vec<FileDiff>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_commit_diff_inner(&host, &folder, &hash))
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

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub status: String,
    pub hunks: Vec<DiffHunk>,
    pub staged: bool,
    // Also has unstaged changes, so a commit would leave part of the file out.
    // Set in every scope, whatever `staged` says there.
    pub partly_staged: bool,
    /// Git blob id of the whole file after the change, all zeros once deleted.
    /// `None` when it was not read in full, so equal ids always mean equal content.
    pub content_id: Option<String>,
    /// Line count of the whole file, set when `hunks` holds only its first part.
    pub truncated_from: Option<u32>,
    /// Set when the file is too large to count, so `truncated_from` is only the lines shown.
    pub truncated_from_at_least: bool,
    /// Changes with any other field, so the window can tell an unchanged file
    /// without comparing its lines. Only `GitDiff::new` sets it.
    pub version: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitDiff {
    pub files: Vec<FileDiff>,
    // Set when `files` is good but its untracked files are missing or incomplete.
    pub untracked_error: Option<String>,
}

impl GitDiff {
    fn new(mut files: Vec<FileDiff>, untracked_error: Option<String>) -> Result<Self, AppError> {
        for file in &mut files {
            let json = serde_json::to_vec(file).map_err(AppError::io)?;
            file.version = git2::Oid::hash_object(git2::ObjectType::Blob, &json)?.to_string();
        }
        Ok(GitDiff { files, untracked_error })
    }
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

// Reads the new id of `<old>..<new>[ <mode>]`. Only `--full-index` prints it
// whole, and an abbreviated one proves nothing about the content.
pub(crate) fn parse_index_line_content_id(ids: &str) -> Option<String> {
    let new_id = ids.split_whitespace().next()?.split_once("..")?.1;
    (new_id.len() >= 40).then(|| new_id.to_string())
}

// Git quotes a path that holds a quote, a backslash, a control character or, by
// default, a non-ASCII one, with C escapes and octal bytes.
pub(crate) fn unquote_git_path(text: &str) -> String {
    let Some(quoted) = text.strip_prefix('"') else { return text.to_string() };
    let mut path = Vec::new();
    let mut bytes = quoted.bytes();
    while let Some(byte) = bytes.next() {
        path.push(match byte {
            b'"' => break,
            b'\\' => match bytes.next().unwrap_or(b'\\') {
                b'a' => 7,
                b'b' => 8,
                b't' => b'\t',
                b'n' => b'\n',
                b'v' => 11,
                b'f' => 12,
                b'r' => b'\r',
                digit @ b'0'..=b'7' => bytes.by_ref().take(2).fold(digit - b'0', |byte, d| (byte << 3) | (d & 7)),
                escaped => escaped,
            },
            byte => byte,
        });
    }
    String::from_utf8_lossy(&path).into_owned()
}

// The path of `a/<path> b/<path>`. Both halves are the same but for a rename or
// a copy, whose path is on a line of its own.
pub(crate) fn parse_diff_header_path(names: &str) -> String {
    let old = if names.starts_with('"') { names } else { names.get(..names.len() / 2).unwrap_or(names) };
    let path = unquote_git_path(old);
    path.strip_prefix("a/").map(str::to_string).unwrap_or(path)
}

pub fn parse_git_diff_text(text: &str) -> Vec<FileDiff> {
    let mut files: Vec<FileDiff> = Vec::new();
    let mut current: Option<FileDiff> = None;
    let mut old_lineno = 0u32;
    let mut new_lineno = 0u32;
    let mut is_submodule = false;

    for line in text.lines() {
        // `diff --cc`, a conflicted file, has another format and is left out.
        if line.starts_with("diff --") {
            files.extend(current.take());
        }
        if let Some(names) = line.strip_prefix("diff --git ") {
            let path = parse_diff_header_path(names);
            current = Some(FileDiff { path, status: "M".to_string(), ..Default::default() });
            is_submodule = false;
        } else if let Some(f) = current.as_mut() {
            if f.hunks.is_empty() && line.ends_with(" 160000") {
                is_submodule = true;
            }
            if line.starts_with("new file mode") {
                f.status = "A".to_string();
            } else if line.starts_with("deleted file mode") {
                f.status = "D".to_string();
            } else if let Some(ids) = line.strip_prefix("index ") {
                f.content_id = parse_index_line_content_id(ids).filter(|_| !is_submodule);
            } else if let Some(rest) = line.strip_prefix("rename to ") {
                f.status = "R".to_string();
                f.path = unquote_git_path(rest);
            } else if let Some(rest) = line.strip_prefix("copy to ") {
                f.status = "C".to_string();
                f.path = unquote_git_path(rest);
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

fn file_path(file: git2::DiffFile) -> Option<String> {
    file.path().map(|p| p.to_string_lossy().to_string())
}

// libgit2 fills the id of a working-tree file in as it loads the content, and
// leaves it zero for a file it skips (over its size limit, binary by attribute).
// A submodule's id is its commit, which says nothing of the edits inside it.
fn delta_content_id(delta: &git2::DiffDelta, path: &str) -> Option<String> {
    use git2::{FileMode, Oid};
    let file = delta.new_file();
    if delta.status() == git2::Delta::Deleted || file_path(delta.new_file()).as_deref() != Some(path) {
        return Some(Oid::zero().to_string());
    }
    let is_file = matches!(file.mode(), FileMode::Blob | FileMode::BlobExecutable | FileMode::Link);
    (is_file && !file.id().is_zero()).then(|| file.id().to_string())
}

// The worktree is back at the old content while the index is not, which libgit2
// still lists. Only known once the content was loaded, as that fills the new id in.
pub(crate) fn is_undone(delta: &git2::DiffDelta) -> bool {
    let (old, new) = (delta.old_file(), delta.new_file());
    delta.status() == git2::Delta::Modified && old.id() == new.id() && old.mode() == new.mode()
}

fn whole_file_header(lines: usize) -> String {
    format!("@@ -0,0 +1,{lines} @@")
}

// `row_for` gives a delta's (path, status) row, or `None` to leave it out. Untracked
// files too large to read whole are read from `untracked_root`, when it is given.
fn diff_to_file_diffs(
    diff: &git2::Diff,
    untracked_root: Option<&Path>,
    row_for: impl Fn(&git2::DiffDelta) -> Option<(String, String)>,
) -> Result<Vec<FileDiff>, git2::Error> {
    let mut files = Vec::new();
    for index in 0..diff.deltas().len() {
        let Some(delta) = diff.get_delta(index) else { continue };
        let Some((path, status)) = row_for(&delta) else { continue };
        let is_untracked = delta.status() == git2::Delta::Untracked;
        if let Some(file) = untracked_root.filter(|_| is_untracked).map(|root| root.join(&path)) {
            if file.symlink_metadata().is_ok_and(|m| m.is_file() && m.len() > UNTRACKED_READ_LIMIT_BYTES as u64) {
                let head = read_head(&file).map_err(|e| git2::Error::from_str(&format!("could not read '{path}': {e}")))?;
                files.push(FileDiff { status, ..untracked_file_diff(&path, &head, None) });
                continue;
            }
        }
        let patch = git2::Patch::from_diff(diff, index)?;
        // Only now, as loading the content is what fills the id in.
        let content_id = diff.get_delta(index).and_then(|delta| delta_content_id(&delta, &path));
        let mut file = FileDiff { path, status, content_id, ..Default::default() };
        if let Some(patch) = &patch {
            for hunk in 0..patch.num_hunks() {
                add_hunk(&mut file, patch, hunk, is_untracked)?;
            }
        }
        files.push(file);
    }
    Ok(files)
}

fn add_hunk(file: &mut FileDiff, patch: &git2::Patch, index: usize, is_untracked: bool) -> Result<(), git2::Error> {
    let (hunk, line_count) = patch.hunk(index)?;
    let mut header = String::from_utf8_lossy(hunk.header()).trim_end().to_string();
    let mut lines: Vec<DiffLine> = Vec::new();
    let mut bytes_read = 0;
    for line in 0..line_count {
        let line = patch.line_in_hunk(index, line)?;
        let origin = line.origin();
        if !matches!(origin, ' ' | '+' | '-') {
            continue;
        }
        let mut bytes = line.content();
        bytes_read += bytes.len();
        let is_cut = is_untracked && bytes_read > UNTRACKED_FILE_CAP_BYTES;
        if is_cut {
            file.truncated_from = Some(hunk.new_lines());
            header = whole_file_header(lines.len().max(1));
            if !lines.is_empty() {
                break;
            }
            bytes = &bytes[..UNTRACKED_FILE_CAP_BYTES];
        }
        let content = String::from_utf8_lossy(bytes).trim_end_matches('\n').to_string();
        lines.push(DiffLine { origin, content, old_lineno: line.old_lineno(), new_lineno: line.new_lineno() });
        if is_cut {
            break;
        }
    }
    file.hunks.push(DiffHunk { header, lines });
    Ok(())
}

fn read_head(file: &Path) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    let mut head = Vec::new();
    std::fs::File::open(file)?.take(UNTRACKED_FILE_CAP_BYTES as u64 + 1).read_to_end(&mut head)?;
    Ok(head)
}

// HEAD's tree, or `None` on an unborn branch (no commits yet) — every diff
// function below treats `None` as an empty tree, so a fresh repo's staged
// files still show up as additions.
pub(crate) fn head_tree(repo: &git2::Repository) -> Result<Option<git2::Tree<'_>>, git2::Error> {
    if_exists(repo.head())?.map(|head| head.peel_to_tree()).transpose()
}

/// The full id of a commit, so never an option, a range or a piece of a script.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct CommitId(String);

impl CommitId {
    pub(crate) fn parse(id: &str) -> Result<Self, AppError> {
        // SHA-1 or SHA-256.
        if !matches!(id.len(), 40 | 64) || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(AppError::git("invalid commit id"));
        }
        Ok(CommitId(id.to_string()))
    }

    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }
}

// The staged and unstaged scopes have their own base.
fn parse_base(scope: &str, base: Option<String>) -> Result<Option<CommitId>, AppError> {
    if base.is_some() && scope != "all" {
        return Err(AppError::git("a base commit needs the scope \"all\""));
    }
    base.as_deref().map(CommitId::parse).transpose()
}

#[cfg(test)]
pub(crate) fn read_git_diff_blocking(folder: &str, scope: &str) -> Result<GitDiff, AppError> {
    read_git_diff_from(folder, scope, None)
}

// `base` takes the place of HEAD in the "all" scope. The rows then have no stage state.
pub(crate) fn read_git_diff_from(folder: &str, scope: &str, base: Option<&CommitId>) -> Result<GitDiff, AppError> {
    match read_diff_files(folder, scope, base, true) {
        Ok(files) => GitDiff::new(files, None),
        // One unreadable untracked file fails the whole diff: list the
        // untracked files without their content instead.
        Err(e) => match read_diff_files(folder, scope, base, false) {
            Ok(files) => GitDiff::new(files, Some(AppError::from(e).message)),
            Err(_) => Err(e.into()),
        },
    }
}

fn read_diff_files(folder: &str, scope: &str, base: Option<&CommitId>, untracked_content: bool) -> Result<Vec<FileDiff>, git2::Error> {
    let Some(repo) = discover_repo(folder)? else { return Ok(vec![]) };
    let statuses = git_statuses(folder)?.by_path;
    let tree = match base {
        Some(CommitId(id)) => Some(repo.find_commit(git2::Oid::from_str(id)?)?.tree()?),
        None => head_tree(&repo)?,
    };
    let mut opts = git2::DiffOptions::new();
    // include_untracked alone lists new files with no hunks; show_untracked_content
    // is required to get their line content into the diff (git2 0.20 DiffOptions).
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .show_untracked_content(untracked_content);
    // Scoped to the workspace folder, like the remote diff's `-- .`; paths stay repo-root relative.
    let (prefix, spec) = folder_scope(&repo, Path::new(folder));
    opts.pathspec(spec);

    let mut diff = match scope {
        "staged" => repo.diff_tree_to_index(tree.as_ref(), None, Some(&mut opts)),
        "unstaged" => repo.diff_index_to_workdir(None, Some(&mut opts)),
        _ => repo.diff_tree_to_workdir_with_index(tree.as_ref(), Some(&mut opts)),
    }?;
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
    // Keyed by whichever side is in the folder, so a move out of it (paired
    // when the pathspec is match-all) keeps its in-folder row.
    let in_folder = |file: git2::DiffFile| file_path(file).filter(|p| p.starts_with(&prefix));
    let mut files = diff_to_file_diffs(&diff, repo.workdir().filter(|_| untracked_content), |delta| {
        let path = in_folder(delta.new_file()).or_else(|| in_folder(delta.old_file()))?;
        let status = match statuses.get(&path) {
            // The status counts from HEAD.
            Some(status) if base.is_none() || delta.status() == git2::Delta::Untracked => status.code.clone(),
            _ => delta_status_char(delta.status()).to_string(),
        };
        Some((path, status))
    })?;
    if let Some(root) = repo.workdir().filter(|_| scope != "staged") {
        forget_deleted_id_of_files_on_disk(&mut files, |path| root.join(path).symlink_metadata().is_ok_and(|file| !file.is_dir()));
    }
    if base.is_some() {
        let undone: HashSet<String> = diff.deltas().filter(is_undone).filter_map(|delta| file_path(delta.new_file())).collect();
        files.retain(|file| !undone.contains(&file.path));
    } else {
        mark_stage_state(&mut files, statuses.iter().filter(|(path, _)| path.starts_with(&prefix)), scope);
    }
    Ok(files)
}

// A path that is gone from the index can still be on disk, where the diff did not
// read it: its deleted id would then claim that it has no content.
fn forget_deleted_id_of_files_on_disk(files: &mut [FileDiff], on_disk: impl Fn(&str) -> bool) {
    for file in files {
        let deleted = file.content_id.as_ref().is_some_and(|id| id.bytes().all(|b| b == b'0'));
        if deleted && on_disk(&file.path) {
            file.content_id = None;
        }
    }
}

// `statuses` must be limited to the workspace folder.
fn mark_stage_state<'a>(files: &mut Vec<FileDiff>, statuses: impl Iterator<Item = (&'a String, &'a PathStatus)>, scope: &str) {
    let mut statuses: HashMap<&str, &PathStatus> = statuses.map(|(path, status)| (path.as_str(), status)).collect();
    for file in files.iter_mut() {
        let status = statuses.remove(file.path.as_str());
        file.partly_staged = status.is_some_and(|s| s.staged && s.unstaged);
        file.staged = match scope {
            "staged" => true,
            "unstaged" => false,
            _ => status.is_some_and(|s| s.staged),
        };
    }
    if matches!(scope, "staged" | "unstaged") {
        return;
    }
    // When the worktree undoes a staged change (a new file staged, then deleted),
    // HEAD vs worktree shows nothing, yet a commit would still take that change.
    let mut undone: Vec<FileDiff> = statuses
        .into_iter()
        .filter(|(_, s)| s.staged && s.unstaged)
        .map(|(path, s)| FileDiff { path: path.to_string(), status: s.code.clone(), staged: true, partly_staged: true, ..Default::default() })
        .collect();
    undone.sort_by(|a, b| a.path.cmp(&b.path));
    files.extend(undone);
}

#[tauri::command]
pub async fn read_git_diff(folder: String, scope: Option<String>, base: Option<String>) -> Result<GitDiff, AppError> {
    let scope = scope.unwrap_or_else(|| "all".to_string());
    let base = parse_base(&scope, base)?;
    tauri::async_runtime::spawn_blocking(move || read_git_diff_from(&folder, &scope, base.as_ref()))
        .await
        .map_err(AppError::io)?
}

// The empty tree's well-known, repo-independent SHA (`git hash-object -t tree
// /dev/null`) — used as the diff base on an unborn branch, where naming `HEAD`
// directly fails with "ambiguous argument 'HEAD'".
const EMPTY_TREE_SHA: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

// Builds the remote `git diff` invocation for a scope. "all" resolves HEAD on
// the remote shell itself (falling back to the empty tree on an unborn
// branch) so the diff base always names a valid tree-ish; `--cached` already
// handles an unborn branch correctly on its own.
fn build_remote_diff_command(folder: &str, scope: &str, base: Option<&CommitId>) -> String {
    let safe = remote_path_arg(folder);
    if let Some(CommitId(base)) = base {
        return format!("git -C {safe} {DIFF_CONFIG} diff {base} {DIFF_TEXT_ARGS} --full-index -- .");
    }
    match scope {
        "staged" => format!("git -C {safe} {DIFF_CONFIG} diff --cached {DIFF_TEXT_ARGS} -- ."),
        "unstaged" => format!("git -C {safe} {DIFF_CONFIG} diff {DIFF_TEXT_ARGS} -- ."),
        _ => format!(
            "ref=$(git -C {safe} rev-parse -q --verify HEAD || echo {EMPTY_TREE_SHA}); \
             git -C {safe} {DIFF_CONFIG} diff \"$ref\" {DIFF_TEXT_ARGS} --full-index -- ."
        ),
    }
}

// Untracked files never show up in `git diff` — list them separately and
// base64-encode each one's content, matching the local git2 path (which folds
// untracked files into the same diff via include_untracked). A path and base64
// text never hold a NUL, so that is what ends each of them. Both paths show only
// the whole lines in the first 256 KiB of each file, to keep a stray build
// artifact from blocking the panel.
const ATELIER_UNTRACKED_MARKER: &str = "===ATELIER_UNTRACKED===";
const UNTRACKED_FILE_CAP_BYTES: usize = 256 * 1024;
// Every refresh reads an untracked file whole up to this size, to count its lines
// and, locally, to identify it. Of a larger one it reads only the part shown.
const UNTRACKED_READ_LIMIT_BYTES: usize = 16 * 1024 * 1024;

// Builds the untracked-files listing script, run under an explicit `bash -c`
// (rather than whatever the remote's login shell happens to be) because the
// loop needs bash's `read -d ''`; `set -o pipefail` makes a failing `git
// ls-files` fail the whole pipeline instead of being masked by the trailing
// `while` loop's own (always-zero) exit status. `base64 | tr -d '\n'` avoids
// GNU coreutils' `-w0`, which BSD/macOS `base64` doesn't support.
// `--full-name` keeps the paths repo-root-relative like `git diff`'s even
// when `folder` is a subdirectory, so per-file actions get one path base.
// An unreadable file is still listed, and fails the script once all are. A
// symlink reads as its target path, like in git, and is never followed: it may
// lead to a pipe that never ends, or to the list the loop itself reads. One byte
// over the cap tells a cut file, whose line count then follows its content, unless
// it is binary or too large to count.
fn build_remote_untracked_command(folder: &str) -> String {
    let safe = remote_path_arg(folder);
    let script = format!(
        "set -o pipefail; \
         top=$(git -C {safe} rev-parse --show-toplevel) || exit 1; \
         printf '{ATELIER_UNTRACKED_MARKER}\\n'; \
         git -C {safe} ls-files -z --others --exclude-standard --full-name | {{ \
         while IFS= read -r -d '' f; do \
             p=\"$top/$f\"; \
             size=0; \
             if [ ! -L \"$p\" ] && [ -f \"$p\" ]; then size=$(wc -c 2>/dev/null <\"$p\"); fi; \
             printf '%s\\0' \"$f\"; \
             if [ -L \"$p\" ]; then readlink -n \"$p\"; \
             elif [ -f \"$p\" ]; then head -c {read} -- \"$p\"; \
             fi 2>/dev/null | base64 | tr -d '\\n'; \
             printf '\\0'; \
             if [ ${{size:-0}} -gt {UNTRACKED_FILE_CAP_BYTES} ] && [ $size -le {UNTRACKED_READ_LIMIT_BYTES} ] \
                 && [ $(head -c 8000 -- \"$p\" | LC_ALL=C tr -dc '\\000' | wc -c) -eq 0 ]; then \
                 ends=$(head -c {UNTRACKED_READ_LIMIT_BYTES} -- \"$p\" | LC_ALL=C tr -dc '\\n' | wc -c); \
                 last=$(tail -c 1 -- \"$p\" | LC_ALL=C tr -dc '\\n' | wc -c); \
                 printf '%s' $((ends + 1 - last)); \
             fi 2>/dev/null; \
             printf '\\0'; \
             if [ ! -L \"$p\" ] && [ -f \"$p\" ] && [ ! -r \"$p\" ]; then echo \"could not read '$f'\" >&2; failed=1; fi; \
         done; exit ${{failed:-0}}; }}",
        read = UNTRACKED_FILE_CAP_BYTES + 1,
    );
    format!("bash -c {}", shell_quote(&script))
}

// Whatever was listed, and why the listing is incomplete if it is.
fn untracked_files_from(output: Result<std::process::Output, AppError>) -> (Vec<FileDiff>, Option<String>) {
    match output {
        Ok(output) => (
            parse_untracked_blocks(&String::from_utf8_lossy(&output.stdout)),
            remote_git_text(&output).err().map(|e| e.message),
        ),
        Err(e) => (Vec::new(), Some(e.message)),
    }
}

// Parses the `<path>\0<base64 content>\0<line count>\0` records produced by
// `build_remote_untracked_command`, turning each into an all-additions
// FileDiff — matching how the local git2 path represents untracked content.
fn parse_untracked_blocks(text: &str) -> Vec<FileDiff> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    let mut files = Vec::new();
    let Some((_, list)) = text.split_once(&format!("{ATELIER_UNTRACKED_MARKER}\n")) else { return files };
    // What follows the last NUL is empty, or a file that was cut short.
    let mut fields: Vec<&str> = list.split('\0').collect();
    fields.pop();
    for record in fields.chunks_exact(3) {
        let (path, encoded, line_count) = (record[0], record[1], record[2]);
        let decoded = STANDARD.decode(encoded).unwrap_or_default();
        files.push(untracked_file_diff(path, &decoded, line_count.parse().ok()));
    }
    files
}

// An all-additions row from the first bytes of a file, one more than the cap when it is longer.
fn untracked_file_diff(path: &str, head: &[u8], line_count: Option<u32>) -> FileDiff {
    let is_cut = head.len() > UNTRACKED_FILE_CAP_BYTES;
    // Git's own test for a binary file, which shows no lines.
    let is_binary = head.iter().take(8000).any(|byte| *byte == 0);
    let shown = match &head[..head.len().min(UNTRACKED_FILE_CAP_BYTES)] {
        _ if is_binary => &[],
        part if is_cut => &part[..part.iter().rposition(|byte| *byte == b'\n').map_or(part.len(), |end| end + 1)],
        whole => whole,
    };
    let content = String::from_utf8_lossy(shown);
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
    let shown_lines = lines.len() as u32;
    // The file can change between its two reads.
    let line_count = line_count.filter(|count| *count >= shown_lines);
    let is_truncated = is_cut && !is_binary;
    let hunks = if lines.is_empty() {
        vec![]
    } else {
        vec![DiffHunk { header: whole_file_header(lines.len()), lines }]
    };
    // No bytes may also mean an unreadable file, and a full read a cut one.
    let content_id = (!head.is_empty() && !is_cut)
        .then(|| git2::Oid::hash_object(git2::ObjectType::Blob, head).ok())
        .flatten()
        .map(|id| id.to_string());
    FileDiff {
        path: path.to_string(),
        status: "?".to_string(),
        hunks,
        content_id,
        truncated_from: is_truncated.then(|| line_count.unwrap_or(shown_lines)),
        truncated_from_at_least: is_truncated && line_count.is_none(),
        ..Default::default()
    }
}

// Parses `git status --porcelain -z`, whose paths are never quoted, into what
// `git_statuses` reports locally. A rename or copy is followed by its old path.
fn parse_porcelain_z(text: &str) -> HashMap<String, PathStatus> {
    let mut by_path = HashMap::new();
    let mut records = text.split('\0');
    while let Some(record) = records.next() {
        let (Some(&[x, y, _]), Some(path)) = (record.as_bytes().first_chunk::<3>(), record.get(3..)) else { continue };
        let old_path = if matches!(x, b'R' | b'C') || matches!(y, b'R' | b'C') { records.next() } else { None };
        if matches!(&[x, y], b"DD" | b"AA") || x == b'U' || y == b'U' {
            continue;
        }
        let staged = !matches!(x, b' ' | b'?');
        let code = char::from(if staged { x } else { y }).to_string();
        if let Some(old_path) = old_path.filter(|_| x == b'R') {
            record_path_status(&mut by_path, old_path, PathStatus { code: code.clone(), staged, unstaged: false });
        }
        record_path_status(&mut by_path, path, PathStatus { code, staged, unstaged: y != b' ' });
    }
    by_path
}

// Marks where the combined command's porcelain status output starts, after the
// diff text — chosen to match `parse_untracked_blocks`'s existing marker style.
const ATELIER_STATUS_MARKER: &str = "===ATELIER_STATUS===";

// Every scope needs both the diff text and the stage state of its paths (no
// single `git diff` tells a partly staged file apart) — bundled into one remote
// shell round trip rather than two, since `WorkspacePanel` polls this on a
// timer for a remote workspace.
// The "all" scope adds, after an empty record, the paths gone from the index that are
// still on disk: the status does not tell when such a file is ignored.
fn build_remote_diff_and_status_command(folder: &str, scope: &str, base: Option<&CommitId>) -> String {
    let safe = remote_path_arg(folder);
    let diff_cmd = build_remote_diff_command(folder, scope, base);
    let index_base = base.map_or("", |CommitId(id)| id);
    let on_disk_cmd = if scope == "all" {
        format!(
            " && printf '\\0' && top=$(git -C {safe} rev-parse --show-toplevel) \
             && git -C {safe} {DIFF_CONFIG} diff --cached --no-renames --name-only --diff-filter=D -z {index_base} -- . | \
             while IFS= read -r -d '' f; do \
                 if [ -L \"$top/$f\" ] || {{ [ -e \"$top/$f\" ] && [ ! -d \"$top/$f\" ]; }}; then printf '%s\\0' \"$f\"; fi; \
             done"
        )
    } else {
        String::new()
    };
    let script = format!(
        "set -o pipefail; {diff_cmd} && printf '\\n{ATELIER_STATUS_MARKER}\\n' \
         && git -C {safe} status --porcelain -z --untracked-files=all -- .{on_disk_cmd}"
    );
    format!("bash -c {}", shell_quote(&script))
}

// The diff text, the status, and the paths that are staged as deleted but on disk.
fn parse_remote_diff_and_status(text: &str) -> (&str, HashMap<String, PathStatus>, HashSet<&str>) {
    let (diff_text, rest) = text.split_once(&format!("\n{ATELIER_STATUS_MARKER}\n")).unwrap_or((text, ""));
    let (status_text, on_disk) = rest.split_once("\0\0").unwrap_or((rest, ""));
    (diff_text, parse_porcelain_z(status_text), on_disk.split_terminator('\0').collect())
}

fn build_remote_file_diffs(text: &str, untracked: Vec<FileDiff>, scope: &str, base: Option<&CommitId>) -> Vec<FileDiff> {
    let (diff_text, statuses, on_disk) = parse_remote_diff_and_status(text);
    let mut files = parse_git_diff_text(diff_text);
    // A file staged as deleted then recreated is untracked too, but one row as locally.
    let new_files: Vec<FileDiff> = untracked.into_iter().filter(|u| !files.iter().any(|f| f.path == u.path)).collect();
    files.extend(new_files);
    forget_deleted_id_of_files_on_disk(&mut files, |path| on_disk.contains(path));
    if base.is_none() {
        mark_stage_state(&mut files, statuses.iter(), scope);
    }
    files
}

fn read_remote_git_diff_inner(host: &str, folder: &str, scope: &str, base: Option<&CommitId>) -> Result<GitDiff, AppError> {
    let text = read_remote_git(host, folder, &build_remote_diff_and_status_command(folder, scope, base))?;
    // Degrade rather than fail outright: an untracked-listing error (e.g. no
    // `bash` on the remote) shouldn't wipe out the tracked diff that already
    // fetched successfully above, so it is reported beside it.
    let (untracked, untracked_error) = if scope == "staged" {
        (vec![], None)
    } else {
        untracked_files_from(remote_git_output(host, folder, &build_remote_untracked_command(folder)))
    };
    GitDiff::new(build_remote_file_diffs(&text, untracked, scope, base), untracked_error)
}

#[tauri::command]
pub async fn read_remote_git_diff(
    host: String,
    folder: String,
    scope: Option<String>,
    base: Option<String>,
) -> Result<GitDiff, AppError> {
    let scope = scope.unwrap_or_else(|| "all".to_string());
    let base = parse_base(&scope, base)?;
    tauri::async_runtime::spawn_blocking(move || read_remote_git_diff_inner(&host, &folder, &scope, base.as_ref()))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_commit_ops::stage_git_file_blocking;
    use crate::commands::git_test_support::{
        broken_repo, commit_log_test_repo, commit_test_files, diff_test_repo, disable_autocrlf, glob_folder_cases, glob_folder_repo, guard_shell,
        remove_object, run_remote_command, slash_path, unique_test_dir,
    };
    #[cfg(unix)]
    use crate::commands::git_test_support::{output_as_remote, read_as_remote, run_git};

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
    fn local_git_diff_reports_modified_file_hunk() {
        let dir = diff_test_repo("modified");
        std::fs::write(dir.join("tracked.txt"), "line ONE\nline two\n").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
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

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        let new_file = diffs.iter().find(|f| f.path == "new_file.txt").unwrap();
        assert_eq!(new_file.status, "?");
        assert!(new_file.hunks[0].lines.iter().any(|l| l.origin == '+' && l.content == "brand new"));

        std::fs::remove_dir_all(&dir).ok();
    }

    fn content_id_of(files: &[FileDiff], path: &str) -> Option<String> {
        files.iter().find(|f| f.path == path).unwrap_or_else(|| panic!("{path} missing")).content_id.clone()
    }

    fn blob_id(content: &[u8]) -> Option<String> {
        Some(git2::Oid::hash_object(git2::ObjectType::Blob, content).unwrap().to_string())
    }

    fn change_every_kind_of_file(dir: &std::path::Path) {
        commit_test_files(dir, &[("gone.txt", "bye\n"), ("staged.txt", "old\n")]);
        std::fs::write(dir.join("tracked.txt"), "no final newline").unwrap();
        std::fs::write(dir.join("new.txt"), "brand new\n").unwrap();
        std::fs::write(dir.join("new.bin"), [0u8, 159, 146, 150]).unwrap();
        std::fs::write(dir.join("staged.txt"), "staged\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "staged.txt").unwrap();
        std::fs::remove_file(dir.join("gone.txt")).unwrap();
    }

    #[test]
    fn local_git_diff_identifies_the_whole_content_of_each_file() {
        let dir = diff_test_repo("content-id");
        change_every_kind_of_file(&dir);

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        assert_eq!(content_id_of(&diffs, "tracked.txt"), blob_id(b"no final newline"));
        assert_eq!(content_id_of(&diffs, "new.txt"), blob_id(b"brand new\n"));
        assert_eq!(content_id_of(&diffs, "new.bin"), blob_id(&[0, 159, 146, 150]));
        assert_eq!(content_id_of(&diffs, "staged.txt"), blob_id(b"staged\n"));
        assert_eq!(content_id_of(&diffs, "gone.txt"), Some("0".repeat(40)));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn local_git_diff_does_not_identify_a_file_too_large_to_read() {
        let dir = diff_test_repo("content-id-large");
        std::fs::File::create(dir.join("huge.bin")).unwrap().set_len(600 * 1024 * 1024).unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        assert_eq!(content_id_of(&diffs, "huge.bin"), None);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn remote_git_diff_identifies_content_like_the_local_one() {
        let dir = diff_test_repo("content-id-remote");
        change_every_kind_of_file(&dir);
        let folder = dir.to_str().unwrap();
        let run = |command: String| {
            let output = std::process::Command::new("sh").args(["-c", &command]).output().unwrap();
            assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
            String::from_utf8_lossy(&output.stdout).into_owned()
        };

        let mut remote = parse_git_diff_text(&run(build_remote_diff_command(folder, "all", None)));
        remote.extend(parse_untracked_blocks(&run(build_remote_untracked_command(folder))));

        let local = read_git_diff_blocking(folder, "all").unwrap().files;
        assert_eq!(remote.len(), local.len());
        for file in &local {
            assert!(file.content_id.is_some(), "{}", file.path);
            assert_eq!(content_id_of(&remote, &file.path), file.content_id, "{}", file.path);
        }

        std::fs::remove_dir_all(&dir).ok();
    }

    fn file_named<'a>(files: &'a [FileDiff], path: &str) -> &'a FileDiff {
        files.iter().find(|f| f.path == path).unwrap_or_else(|| panic!("{path} missing"))
    }

    // Every way an untracked file can be larger than what is shown of it.
    fn write_large_untracked_files(dir: &Path) {
        let cap = UNTRACKED_FILE_CAP_BYTES;
        let lines = "0123456789\n".repeat(cap / 10);
        let write = |name: &str, content: &[u8]| std::fs::write(dir.join(name), content).unwrap();
        write("lines.txt", lines.as_bytes());
        write("no final newline.txt", format!("{lines}end").as_bytes());
        write("late nul.txt", format!("{lines}a\0b\0c\n").as_bytes());
        write("one line.txt", "é".repeat(cap).as_bytes());
        write("exact.txt", "a\n".repeat(cap / 2).as_bytes());
        write("large.bin", &vec![0u8; cap * 2]);
        write("too large to count.txt", "0123456789\n".repeat(UNTRACKED_READ_LIMIT_BYTES / 11 + 1).as_bytes());
    }

    #[test]
    fn a_large_untracked_file_is_cut_and_counted() {
        let dir = diff_test_repo("untracked-cap");
        let cap = UNTRACKED_FILE_CAP_BYTES;
        write_large_untracked_files(&dir);
        let files = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        let truncated = |path: &str| (file_named(&files, path).truncated_from, file_named(&files, path).truncated_from_at_least);

        let count = (cap / 10) as u32;
        assert_eq!(truncated("lines.txt"), (Some(count), false));
        assert_eq!(truncated("no final newline.txt"), (Some(count + 1), false));
        assert_eq!(truncated("late nul.txt"), (Some(count + 1), false));
        assert_eq!(truncated("one line.txt"), (Some(1), false));
        assert_eq!(truncated("too large to count.txt"), (Some((cap / 11) as u32), true));
        for path in ["exact.txt", "large.bin"] {
            assert_eq!(truncated(path), (None, false), "{path}");
        }

        let lines = file_named(&files, "lines.txt");
        assert_eq!(lines.status, "?");
        assert_eq!(lines.hunks[0].lines.len(), cap / 11);
        assert_eq!(lines.hunks[0].header, format!("@@ -0,0 +1,{} @@", cap / 11));
        assert_eq!(lines.content_id, blob_id("0123456789\n".repeat(cap / 10).as_bytes()));
        assert_eq!(content_id_of(&files, "too large to count.txt"), None);
        assert_eq!(file_named(&files, "one line.txt").hunks[0].lines[0].content.chars().count(), cap / 2);
        assert_eq!(file_named(&files, "exact.txt").hunks[0].lines.len(), cap / 2);
        assert!(file_named(&files, "large.bin").hunks.is_empty());

        stage_git_file_blocking(dir.to_str().unwrap(), "lines.txt").unwrap();
        let staged = read_git_diff_blocking(dir.to_str().unwrap(), "staged").unwrap().files;
        assert_eq!(content_id_of(&staged, "lines.txt"), lines.content_id);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn a_large_untracked_file_is_cut_and_counted_the_same_remotely() {
        let dir = diff_test_repo("untracked-cap-remote");
        write_large_untracked_files(&dir);
        std::fs::File::create(dir.join("huge.bin")).unwrap().set_len(600 * 1024 * 1024).unwrap();
        let local = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        let remote = remote_diff_in_shell(Path::new("bash"), &dir, "all");
        assert_eq!(remote.len(), local.len());
        for local in &local {
            let remote = file_named(&remote, &local.path);
            assert_eq!(
                (remote.truncated_from, remote.truncated_from_at_least),
                (local.truncated_from, local.truncated_from_at_least),
                "{}",
                local.path
            );
            assert!(remote.hunks == local.hunks, "{}", local.path);
        }
        let huge = file_named(&remote, "huge.bin");
        assert_eq!((huge.hunks.len(), huge.truncated_from, &huge.content_id), (0, None, &None));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_cut_file_without_a_usable_count_has_at_least_the_lines_shown() {
        let encoded = b64(&"a\n".repeat(UNTRACKED_FILE_CAP_BYTES));
        let shown = (UNTRACKED_FILE_CAP_BYTES / 2) as u32;
        for (count, expected) in [("", (shown, true)), ("1", (shown, true)), ("262144", (262144, false))] {
            let files = parse_untracked_blocks(&format!("{ATELIER_UNTRACKED_MARKER}\ncut.txt\0{encoded}\0{count}\0"));
            assert_eq!((files[0].truncated_from, files[0].truncated_from_at_least), (Some(expected.0), expected.1), "{count}");
        }
    }

    #[test]
    fn the_version_of_a_file_changes_only_with_its_diff_or_stage_state() {
        let dir = diff_test_repo("version");
        let folder = dir.to_str().unwrap();
        let versions = || -> Vec<String> { ["a.txt", "tracked.txt"].map(|path| {
            read_git_diff_blocking(folder, "all").unwrap().files.into_iter().find(|f| f.path == path).unwrap().version
        }).into() };
        std::fs::write(dir.join("a.txt"), "new\n").unwrap();
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        let before = versions();
        assert_eq!(versions(), before);

        std::fs::write(dir.join("a.txt"), "now\n").unwrap();
        let edited = versions();
        assert_ne!(edited[0], before[0]);
        assert_eq!(edited[1], before[1]);

        stage_git_file_blocking(folder, "tracked.txt").unwrap();
        let staged = versions();
        assert_ne!(staged[1], edited[1]);
        std::fs::write(dir.join("tracked.txt"), "changed again\n").unwrap();
        stage_git_file_blocking(folder, "tracked.txt").unwrap();
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        assert_ne!(versions()[1], staged[1], "partly staged, with the same diff");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn diff_text_has_no_content_id_without_proof_of_the_content() {
        let id = "a".repeat(40);
        let old = "b".repeat(40);
        let text = format!(
            "diff --git a/short.txt b/short.txt\nindex 1111111..2222222 100644\n\
             diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n\
             diff --git a/lib b/lib\nindex {old}..{id} 160000\n\
             diff --git a/lib2 b/lib2\nnew file mode 160000\nindex {old}..{id}\n\
             diff --git a/logo.png b/logo.png\nindex {old}..{id} 100644\nBinary files a/logo.png and b/logo.png differ\n"
        );
        let files = parse_git_diff_text(&text);
        for path in ["short.txt", "run.sh", "lib", "lib2"] {
            assert_eq!(content_id_of(&files, path), None, "{path}");
        }
        assert_eq!(content_id_of(&files, "logo.png"), Some(id));
    }

    #[test]
    fn local_git_diff_in_a_subfolder_workspace_lists_only_that_folder_with_root_relative_paths() {
        let dir = diff_test_repo("subfolder-scope");
        commit_test_files(&dir, &[("apps/web/page.txt", "one\n"), ("apps/website/other.txt", "one\n")]);
        std::fs::write(dir.join("tracked.txt"), "root change\n").unwrap();
        std::fs::write(dir.join("apps/web/page.txt"), "two\n").unwrap();
        std::fs::write(dir.join("apps/web/new.txt"), "new\n").unwrap();
        std::fs::write(dir.join("apps/website/other.txt"), "two\n").unwrap();
        let folder = dir.join("apps/web");

        for scope in ["all", "unstaged"] {
            let mut paths: Vec<String> = read_git_diff_blocking(folder.to_str().unwrap(), scope).unwrap().files.into_iter().map(|f| f.path).collect();
            paths.sort();
            assert_eq!(paths, ["apps/web/new.txt", "apps/web/page.txt"], "scope {scope}");
        }

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_git_diff_scopes_a_folder_with_glob_characters_literally() {
        for (folder, siblings) in glob_folder_cases() {
            let dir = glob_folder_repo(folder, &siblings);

            let diffs = read_git_diff_blocking(dir.join(folder).to_str().unwrap(), "all").unwrap().files;
            let mut paths: Vec<&str> = diffs.iter().map(|f| f.path.as_str()).collect();
            paths.sort();
            let expected = [format!("{folder}/gone.txt"), format!("{folder}/new.txt"), format!("{folder}/page.txt")];
            assert_eq!(paths, expected.iter().map(String::as_str).collect::<Vec<_>>(), "{folder:?}");
            assert_eq!(diffs.iter().find(|f| f.path.ends_with("gone.txt")).unwrap().status, "D");

            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn local_git_diff_staged_scope_in_a_subfolder_workspace_lists_only_that_folder() {
        let dir = diff_test_repo("subfolder-staged");
        let root = dir.to_str().unwrap();
        commit_test_files(&dir, &[("apps/web/page.txt", "one\n")]);
        std::fs::write(dir.join("apps/web/page.txt"), "two\n").unwrap();
        std::fs::write(dir.join("tracked.txt"), "root change\n").unwrap();
        stage_git_file_blocking(root, "apps/web/page.txt").unwrap();
        stage_git_file_blocking(root, "tracked.txt").unwrap();

        let diffs = read_git_diff_blocking(dir.join("apps/web").to_str().unwrap(), "staged").unwrap().files;
        let paths: Vec<&str> = diffs.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["apps/web/page.txt"]);

        std::fs::remove_dir_all(&dir).ok();
    }

    // Only the folder side of the move is in its diff: with a literal pathspec
    // the deletion half, with a match-all one (glob folder) a paired rename.
    // Either way the row is keyed by the in-folder path and, since the status
    // scan keys a rename under its old path too, stays a staged "R" (which
    // also keeps Discard hidden for half a rename).
    #[test]
    fn local_git_diff_keeps_a_staged_move_out_of_the_folder_a_staged_rename() {
        for folder in ["apps/web", "app/[id]"] {
            let dir = diff_test_repo("subfolder-move-out");
            let root = dir.to_str().unwrap();
            let page = format!("{folder}/page.txt");
            commit_test_files(&dir, &[(&page, "a file that moves out of the folder\n")]);
            std::fs::rename(dir.join(&page), dir.join("moved.txt")).unwrap();
            stage_git_file_blocking(root, &page).unwrap();
            stage_git_file_blocking(root, "moved.txt").unwrap();

            let diffs = read_git_diff_blocking(dir.join(folder).to_str().unwrap(), "all").unwrap().files;
            assert_eq!(diffs.len(), 1, "{folder}");
            assert_eq!(diffs[0].path, page);
            assert_eq!(diffs[0].status, "R");
            assert!(diffs[0].staged);

            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn local_git_diff_on_clean_repo_yields_no_files() {
        let dir = diff_test_repo("clean");
        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        assert!(diffs.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_git_diff_inner_returns_err_for_unreachable_host() {
        // Only covers the error path: an unreachable SSH host yields Err.
        // SSH command construction is not asserted here.
        let result = read_remote_git_diff_inner("nonexistent-host-for-test", "/tmp", "all", None);
        assert!(result.is_err());
    }

    #[test]
    fn read_git_diff_all_scope_marks_staged_and_unstaged_files() {
        let dir = diff_test_repo("all-scope-staged-flag");
        std::fs::write(dir.join("tracked.txt"), "staged change\n").unwrap();
        stage_git_file_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();
        std::fs::write(dir.join("untracked.txt"), "not staged\n").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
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

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "staged").unwrap().files;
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

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        assert!(!diffs.iter().any(|f| f.path == "tracked.txt"));
        let entry = diffs.iter().find(|f| f.path == "renamed.txt").unwrap();
        assert_eq!(entry.status, "R");
        assert!(entry.staged);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn porcelain_z_tells_staged_partly_staged_and_unstaged_paths_apart() {
        let statuses = parse_porcelain_z("M  staged.rs\0MM both ways.rs\0 M edited.rs\0?? new.txt\0RM renamed.txt\0old.txt\0D  back.txt\0?? back.txt\0UU c.rs\0AA d.rs\0");
        let state = |path: &str| statuses.get(path).map(|s| (s.code.as_str(), s.staged, s.unstaged));
        assert_eq!(state("staged.rs"), Some(("M", true, false)));
        assert_eq!(state("both ways.rs"), Some(("M", true, true)));
        assert_eq!(state("edited.rs"), Some(("M", false, true)));
        assert_eq!(state("new.txt"), Some(("?", false, true)));
        assert_eq!(state("renamed.txt"), Some(("R", true, true)));
        assert_eq!(state("old.txt"), Some(("R", true, false)));
        assert_eq!(state("back.txt"), Some(("D", true, true)));
        assert_eq!((state("c.rs"), state("d.rs")), (None, None));
    }

    // (path, staged, partly staged), sorted by path.
    fn stage_states(files: Vec<FileDiff>) -> Vec<(String, bool, bool)> {
        let mut states: Vec<_> = files.into_iter().map(|f| (f.path, f.staged, f.partly_staged)).collect();
        states.sort();
        states
    }

    // Runs the remote commands in a local shell, as `ssh_exec` would on the host.
    fn remote_diff_in_shell(shell: &Path, folder: &Path, scope: &str) -> Vec<FileDiff> {
        let run = |command: &str| {
            let output = run_remote_command(shell, command);
            assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
            String::from_utf8_lossy(&output.stdout).into_owned()
        };
        let folder = slash_path(folder);
        let untracked = if scope == "staged" { vec![] } else { parse_untracked_blocks(&run(&build_remote_untracked_command(&folder))) };
        build_remote_file_diffs(&run(&build_remote_diff_and_status_command(&folder, scope, None)), untracked, scope, None)
    }

    // One subfolder holding every way a file can be staged, then changed again.
    fn partly_staged_repo(tag: &str) -> std::path::PathBuf {
        let dir = diff_test_repo(tag);
        disable_autocrlf(&git2::Repository::open(&dir).unwrap());
        let long = |name: &str| (1..=20).map(|n| format!("{name} line {n}\n")).collect::<String>();
        let names = ["deleted.txt", "edited twice.txt", "renamed.txt", "recreated.txt", "staged.txt", "undone.txt", "unstaged.txt"];
        let committed: Vec<(String, String)> = names.iter().map(|n| (format!("apps/web/{n}"), long(n))).collect();
        let mut files: Vec<(&str, &str)> = committed.iter().map(|(p, c)| (p.as_str(), c.as_str())).collect();
        files.push(("apps/outside.txt", "one\n"));
        commit_test_files(&dir, &files);

        let write = |path: &str, content: &str| std::fs::write(dir.join(path), content).unwrap();
        let remove = |path: &str| std::fs::remove_file(dir.join(path)).unwrap();
        let stage = |path: &str| stage_git_file_blocking(dir.to_str().unwrap(), path).unwrap();
        for path in ["apps/web/deleted.txt", "apps/web/edited twice.txt", "apps/web/staged.txt", "apps/web/undone.txt", "apps/web/new.txt", "apps/web/new gone.txt", "apps/outside.txt"] {
            write(path, "staged\n");
            stage(path);
        }
        write("apps/web/edited twice.txt", "edited after staging\n");
        write("apps/web/new.txt", "edited after staging\n");
        write("apps/outside.txt", "edited after staging\n");
        write("apps/web/unstaged.txt", "never staged\n");
        write("apps/web/undone.txt", &long("undone.txt"));
        remove("apps/web/deleted.txt");
        remove("apps/web/new gone.txt");
        remove("apps/web/recreated.txt");
        stage("apps/web/recreated.txt");
        write("apps/web/recreated.txt", "back again\n");
        std::fs::rename(dir.join("apps/web/renamed.txt"), dir.join("apps/web/to.txt")).unwrap();
        stage("apps/web/renamed.txt");
        stage("apps/web/to.txt");
        write("apps/web/to.txt", &format!("{}edited after staging\n", long("renamed.txt")));
        dir
    }

    #[test]
    fn diff_marks_partly_staged_files_the_same_locally_and_remotely() {
        let dir = partly_staged_repo("partly-staged");
        let folder = dir.join("apps/web");
        let local = |scope: &str| stage_states(read_git_diff_blocking(folder.to_str().unwrap(), scope).unwrap().files);
        let expect = |rows: &[(&str, bool, bool)]| -> Vec<(String, bool, bool)> {
            rows.iter().map(|(name, staged, partly)| (format!("apps/web/{name}"), *staged, *partly)).collect()
        };

        let all = expect(&[
            ("deleted.txt", true, true),
            ("edited twice.txt", true, true),
            ("new gone.txt", true, true),
            ("new.txt", true, true),
            ("recreated.txt", true, true),
            ("staged.txt", true, false),
            ("to.txt", true, true),
            ("undone.txt", true, true),
            ("unstaged.txt", false, false),
        ]);
        let unstaged: Vec<_> = all.iter().filter(|(path, ..)| !path.ends_with("/staged.txt")).map(|(path, _, partly)| (path.clone(), false, *partly)).collect();
        assert_eq!(local("all"), all);
        assert_eq!(local("unstaged"), unstaged);
        let staged = local("staged");
        assert!(staged.contains(&("apps/web/to.txt".to_string(), true, true)));
        assert!(staged.contains(&("apps/web/staged.txt".to_string(), true, false)));

        if let Some(shell) = guard_shell() {
            assert_eq!(stage_states(remote_diff_in_shell(&shell, &folder, "all")), all);
            assert_eq!(stage_states(remote_diff_in_shell(&shell, &folder, "unstaged")), unstaged);
            // Locally this scope lists a rename as two rows, remotely as one.
            let staged: Vec<_> = staged.into_iter().filter(|(path, ..)| path != "apps/web/renamed.txt").collect();
            assert_eq!(stage_states(remote_diff_in_shell(&shell, &folder, "staged")), staged);
        } else {
            eprintln!("skipping the remote half: no bash available");
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn staging_a_partly_staged_file_stages_the_rest() {
        let dir = partly_staged_repo("stage-the-rest");
        let root = dir.to_str().unwrap();
        for file in read_git_diff_blocking(root, "all").unwrap().files.iter().filter(|f| f.partly_staged) {
            stage_git_file_blocking(root, &file.path).unwrap();
        }
        assert!(!read_git_diff_blocking(root, "all").unwrap().files.iter().any(|f| f.partly_staged));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_diff_text_holding_the_status_marker_does_not_end_the_diff() {
        let text = format!("diff --git a/a.txt b/a.txt\n@@ -0,0 +1 @@\n+{ATELIER_STATUS_MARKER}\n\n{ATELIER_STATUS_MARKER}\nMM a.txt\0");
        let files = build_remote_file_diffs(&text, vec![], "all", None);
        assert_eq!(files[0].hunks[0].lines[0].content, ATELIER_STATUS_MARKER);
        assert!(files[0].partly_staged);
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

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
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
        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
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

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "staged").unwrap().files;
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

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "unstaged").unwrap().files;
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

        let diffs = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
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
        format!("{path}\0{}\0\0", b64(content))
    }

    #[test]
    fn parse_untracked_blocks_builds_all_additions_hunk_per_file() {
        let text = format!(
            "{ATELIER_UNTRACKED_MARKER}\n{}{}",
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
    fn parse_untracked_blocks_identifies_only_content_read_in_full() {
        let whole = "a".repeat(UNTRACKED_FILE_CAP_BYTES);
        let text = [
            format!("{ATELIER_UNTRACKED_MARKER}\n"),
            untracked_block("whole.txt", &whole),
            untracked_block("cut.txt", &"a".repeat(UNTRACKED_FILE_CAP_BYTES + 1)),
            untracked_block("empty-or-unreadable.txt", ""),
        ]
        .concat();
        let files = parse_untracked_blocks(&text);
        assert_eq!(content_id_of(&files, "whole.txt"), blob_id(whole.as_bytes()));
        assert_eq!(content_id_of(&files, "cut.txt"), None);
        assert_eq!(content_id_of(&files, "empty-or-unreadable.txt"), None);
    }

    #[test]
    fn parse_untracked_blocks_skips_files_with_no_content() {
        let text = format!("{ATELIER_UNTRACKED_MARKER}\n{}", untracked_block("empty.txt", ""));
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
    fn parse_untracked_blocks_content_containing_the_marker_or_a_nul_round_trips_safely() {
        let hostile = "===ATELIER_UNTRACKED===\nsome\0text\0\nmore\n";
        let text = format!(
            "{ATELIER_UNTRACKED_MARKER}\n{}{}",
            untracked_block("hostile.txt", hostile),
            untracked_block("after.txt", "still parsed\n"),
        );
        let files = parse_untracked_blocks(&text);
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].path, "hostile.txt");
        assert_eq!(files[0].content_id, blob_id(hostile.as_bytes()));
        assert_eq!(files[1].path, "after.txt");
    }

    #[test]
    fn parse_untracked_blocks_invalid_base64_yields_empty_hunks_not_a_panic() {
        let text = format!("{ATELIER_UNTRACKED_MARKER}\nbad.txt\0not-valid-base64!!\0\0cut short.txt\0Zmly");
        let files = parse_untracked_blocks(&text);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "bad.txt");
    }

    #[test]
    fn build_remote_diff_command_staged_uses_cached() {
        let cmd = build_remote_diff_command("/repo", "staged", None);
        assert!(cmd.contains(&format!("diff --cached {DIFF_TEXT_ARGS}")));
        assert!(!cmd.contains("HEAD"));
    }

    #[test]
    fn build_remote_diff_command_unstaged_has_no_ref_argument() {
        let cmd = build_remote_diff_command("/repo", "unstaged", None);
        assert!(cmd.contains(&format!("git -C '/repo' {DIFF_CONFIG} diff {DIFF_TEXT_ARGS} -- .")));
        assert!(!cmd.contains("--cached"));
        assert!(!cmd.contains("HEAD"));
    }

    #[test]
    fn build_remote_diff_command_all_resolves_head_with_empty_tree_fallback() {
        let cmd = build_remote_diff_command("/repo", "all", None);
        assert!(cmd.contains("rev-parse -q --verify HEAD"));
        assert!(cmd.contains(EMPTY_TREE_SHA));
        assert!(cmd.contains("diff \"$ref\""));
    }

    #[test]
    fn build_remote_diff_command_unknown_scope_defaults_to_all_behavior() {
        assert_eq!(build_remote_diff_command("/repo", "bogus", None), build_remote_diff_command("/repo", "all", None));
    }

    #[test]
    fn build_remote_diff_command_expands_a_tilde_folder() {
        let cmd = build_remote_diff_command("~/projects/api", "unstaged", None);
        assert!(cmd.contains(&format!("git -C \"$HOME\"/'projects/api' {DIFF_CONFIG} diff {DIFF_TEXT_ARGS} -- .")));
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
        assert!(cmd.contains(&format!("head -c {} ", UNTRACKED_FILE_CAP_BYTES + 1)));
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
        assert!(script.contains("top=$(git -C \"$HOME\"/'projects' rev-parse --show-toplevel) || exit 1;"));
        assert!(script.contains("git -C \"$HOME\"/'projects' ls-files -z --others --exclude-standard --full-name"));
        assert!(script.contains(&format!("head -c {} -- \"$p\"", UNTRACKED_FILE_CAP_BYTES + 1)));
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

        let staged = read_git_diff_blocking(dir.to_str().unwrap(), "staged").unwrap().files;
        assert_eq!(staged.len(), 1);
        assert_eq!(staged[0].path, "first.txt");
        assert_eq!(staged[0].status, "A");

        let all = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        assert!(all.iter().any(|f| f.path == "first.txt"));

        std::fs::remove_dir_all(&dir).ok();
    }

    // ── Branches ────────────────────────────────────────────────────────────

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
        let diffs = read_git_commit_diff_blocking(dir.to_str().unwrap(), &hashes[0]).unwrap();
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
        let diffs = read_git_commit_diff_blocking(dir.to_str().unwrap(), root).unwrap();
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "tracked.txt");
        assert_eq!(diffs[0].status, "A");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_diff_for_an_unknown_hash_is_an_error() {
        let dir = diff_test_repo("commit-diff-unknown");
        assert!(read_git_commit_diff_blocking(dir.to_str().unwrap(), "0000000000000000000000000000000000000000").is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn remote_git_commit_diff_inner_returns_err_for_unreachable_host() {
        let result = read_remote_git_commit_diff_inner("nonexistent-host-for-test", "/tmp", "abc123");
        assert!(result.is_err());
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
        let root_diffs = read_git_commit_diff_blocking(dir.to_str().unwrap(), root).unwrap();
        assert_eq!(root_diffs[0].status, "A");

        // ...but a commit that DOES have a parent whose object simply doesn't
        // resolve (simulated by asking for a parent from a commit with none, or a
        // corrupt lookup) must not be silently treated as a root commit. This is
        // exercised indirectly: a non-root commit with a resolvable parent must
        // diff against that parent's tree, not the empty tree.
        let repo = git2::Repository::open(&dir).unwrap();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.parent_count(), 1);
        let child_diffs = read_git_commit_diff_blocking(dir.to_str().unwrap(), &head.id().to_string()).unwrap();
        assert_eq!(child_diffs[0].status, "M");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_diff_reports_a_broken_repository_but_not_a_missing_one() {
        let broken = broken_repo("diff-broken");
        let plain = unique_test_dir("diff-plain");
        for scope in ["all", "staged", "unstaged"] {
            assert!(read_git_diff_blocking(broken.to_str().unwrap(), scope).is_err(), "{scope}");
            assert_eq!(read_git_diff_blocking(plain.to_str().unwrap(), scope).unwrap(), GitDiff::default(), "{scope}");
        }
        assert!(read_git_commit_diff_blocking(broken.to_str().unwrap(), "abc123").is_err());
        assert!(read_git_commit_diff_blocking(plain.to_str().unwrap(), "abc123").unwrap().is_empty());
        std::fs::remove_dir_all(&broken).ok();
        std::fs::remove_dir_all(&plain).ok();
    }

    #[test]
    fn local_diff_with_an_unreadable_head_is_an_error_rather_than_all_files_added() {
        let (dir, hashes) = commit_log_test_repo("diff-lost-head", 1);
        remove_object(&dir, &hashes[0]);
        assert!(read_git_diff_blocking(dir.to_str().unwrap(), "staged").is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    fn make_unreadable(path: &Path) -> bool {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o000)).unwrap();
        std::fs::read(path).is_err()
    }

    #[cfg(unix)]
    #[test]
    fn local_diff_keeps_the_other_files_when_an_untracked_one_is_unreadable() {
        let dir = diff_test_repo("diff-unreadable");
        std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
        std::fs::write(dir.join("locked.txt"), "secret\n").unwrap();
        // Root reads anything, so there is nothing to check there.
        if make_unreadable(&dir.join("locked.txt")) {
            let diff = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap();
            assert!(diff.untracked_error.unwrap().contains("locked.txt"));
            assert!(diff.files.iter().any(|f| f.path == "tracked.txt" && !f.hunks.is_empty()));
            assert!(diff.files.iter().any(|f| f.path == "locked.txt" && f.hunks.is_empty()));
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn remote_untracked_files_keep_the_readable_ones_and_name_the_unreadable() {
        let dir = diff_test_repo("untracked-unreadable");
        std::fs::write(dir.join("a.txt"), "readable\n").unwrap();
        std::fs::write(dir.join("locked.txt"), "secret\n").unwrap();
        std::fs::create_dir(dir.join("nested")).unwrap();
        git2::Repository::init(dir.join("nested")).unwrap();
        let read = || untracked_files_from(Ok(output_as_remote(&dir, &build_remote_untracked_command(dir.to_str().unwrap()))));

        let (files, error) = read();
        assert_eq!(error, None);
        assert_eq!(files.len(), 3);
        if make_unreadable(&dir.join("locked.txt")) {
            let (files, error) = read();
            assert!(error.unwrap().contains("locked.txt"));
            assert!(files.iter().any(|f| f.path == "a.txt" && !f.hunks.is_empty()));
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_failed_untracked_listing_is_reported() {
        assert_eq!(untracked_files_from(Err(AppError::ssh("lost"))), (vec![], Some("lost".to_string())));
    }

    #[cfg(unix)]
    #[test]
    fn remote_diff_fails_in_every_scope_when_only_the_diff_half_of_the_combined_command_does() {
        let (dir, _) = commit_log_test_repo("remote-diff-half", 1);
        let folder = dir.to_str().unwrap();
        std::fs::write(dir.join("tracked.txt"), "staged change\n").unwrap();
        stage_git_file_blocking(folder, "tracked.txt").unwrap();
        std::fs::write(dir.join("tracked.txt"), "later change\n").unwrap();
        let read = |scope: &str| read_as_remote(&dir, &build_remote_diff_and_status_command(folder, scope, None));
        for scope in ["all", "staged", "unstaged"] {
            assert!(build_remote_file_diffs(&read(scope).unwrap(), vec![], scope, None)[0].partly_staged, "{scope}");
        }

        let (committed, staged) = {
            let repo = git2::Repository::open(&dir).unwrap();
            let tree = repo.head().unwrap().peel_to_tree().unwrap();
            let committed = tree.get_name("tracked.txt").unwrap().id().to_string();
            let staged = repo.index().unwrap().get_path(Path::new("tracked.txt"), 0).unwrap().id.to_string();
            (committed, staged)
        };
        remove_object(&dir, &committed);
        remove_object(&dir, &staged);
        assert!(read_as_remote(&dir, &format!("git -C {} status --porcelain -z", remote_path_arg(folder))).is_ok());
        for scope in ["all", "staged", "unstaged"] {
            assert!(read(scope).is_err(), "{scope}");
            assert!(read_git_diff_blocking(folder, scope).is_err(), "{scope}");
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn remote_diff_of_a_repository_without_commits_is_not_an_error() {
        let dir = unique_test_dir("remote-diff-unborn");
        git2::Repository::init(&dir).unwrap();
        let text = read_as_remote(&dir, &build_remote_diff_and_status_command(dir.to_str().unwrap(), "all", None)).unwrap();
        assert!(!text.contains("diff --git"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unquote_git_path_decodes_every_escape() {
        assert_eq!(unquote_git_path(r#""\a\b\t\n\v\f\r\"\\\303\251 é""#), "\u{7}\u{8}\t\n\u{b}\u{c}\r\"\\é é");
        assert_eq!(unquote_git_path(r"plain\t name"), r"plain\t name");
        assert_eq!(unquote_git_path(r#""cut\"#), "cut\\");
    }

    #[test]
    fn a_conflicted_file_does_not_change_the_file_before_it() {
        let files = parse_git_diff_text(&format!(
            "diff --git a/a.txt b/a.txt\nindex {0}..{0} 100644\n@@ -1 +1 @@\n-one\n+two\n\
             diff --cc both.txt\nindex {1},{1}..{1}\n@@@ -1,1 -1,1 +1,2 @@@\n +ours\n+ theirs\n",
            "a".repeat(40),
            "b".repeat(40),
        ));
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].content_id, Some("a".repeat(40)));
        assert_eq!(files[0].hunks[0].lines.len(), 2);
    }

    // Everything two rows of the same file must agree on, sorted by path.
    #[cfg(unix)]
    fn comparable_rows(files: Vec<FileDiff>) -> Vec<(String, String, bool, bool, Option<String>, Vec<String>)> {
        let mut rows: Vec<_> = files
            .into_iter()
            .map(|f| {
                let lines = f.hunks.iter().flat_map(|h| &h.lines).map(|l| format!("{}{}", l.origin, l.content)).collect();
                (f.path, f.status, f.staged, f.partly_staged, f.content_id, lines)
            })
            .collect();
        rows.sort();
        rows
    }

    #[cfg(unix)]
    fn assert_remote_diff_matches_local(dir: &Path) -> Vec<FileDiff> {
        let local = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap();
        assert_eq!(local.untracked_error, None);
        let remote = remote_diff_in_shell(Path::new("bash"), dir, "all");
        let (remote, expected) = (comparable_rows(remote), comparable_rows(local.files.clone()));
        for (remote, expected) in remote.iter().zip(&expected) {
            assert_eq!(remote, expected);
        }
        assert_eq!(remote.len(), expected.len());
        local.files
    }

    #[cfg(unix)]
    const UNUSUAL_NAMES: [&str; 8] =
        ["accent é.txt", "quote \".txt", "tab\t.txt", "line\nbreak.txt", "back\\slash.txt", "z b/file.txt", " space ", "a b/a b/a"];

    #[cfg(unix)]
    #[test]
    fn remote_diff_reads_unusual_names_like_the_local_one() {
        let dir = diff_test_repo("unusual-names");
        let folder = dir.to_str().unwrap();
        let long = |name: &str| (1..=20).map(|n| format!("{name} line {n}\n")).collect::<String>();
        let kinds = ["edited", "gone", "partly", "moved"];
        let committed: Vec<(String, String)> =
            kinds.iter().flat_map(|kind| UNUSUAL_NAMES.map(|name| (format!("{kind}/{name}"), long(&format!("{kind} {name}"))))).collect();
        commit_test_files(&dir, &committed.iter().map(|(p, c)| (p.as_str(), c.as_str())).collect::<Vec<_>>());
        for name in UNUSUAL_NAMES {
            std::fs::write(dir.join("edited").join(name), format!("edited {name}\n")).unwrap();
            std::fs::remove_file(dir.join("gone").join(name)).unwrap();
            let partly = format!("partly/{name}");
            std::fs::write(dir.join(&partly), "staged\n").unwrap();
            stage_git_file_blocking(folder, &partly).unwrap();
            std::fs::write(dir.join(&partly), format!("later {name}\n")).unwrap();
            let (from, to) = (format!("moved/{name}"), format!("moved to/{name}"));
            std::fs::create_dir_all(dir.join(&to).parent().unwrap()).unwrap();
            std::fs::rename(dir.join(&from), dir.join(&to)).unwrap();
            stage_git_file_blocking(folder, &from).unwrap();
            stage_git_file_blocking(folder, &to).unwrap();
            // git prints no id for a move without an edit.
            std::fs::write(dir.join(&to), format!("{}edited\n", long(&format!("moved {name}")))).unwrap();
        }

        for config in ["core.quotePath=true", "core.quotePath=false", "diff.mnemonicPrefix=true", "diff.noprefix=true"] {
            let (key, value) = config.split_once('=').unwrap();
            run_git(&dir, &["config", key, value]);
            let files = assert_remote_diff_matches_local(&dir);
            assert_eq!(files.len(), 4 * UNUSUAL_NAMES.len(), "{config}");
        }

        run_git(&dir, &["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-qam", "all"]);
        let local = read_git_commit_diff_blocking(folder, &git2::Repository::open(&dir).unwrap().head().unwrap().target().unwrap().to_string()).unwrap();
        let remote = parse_git_diff_text(&read_as_remote(&dir, &build_remote_commit_diff_command(folder, "HEAD")).unwrap());
        let paths = |files: &[FileDiff]| files.iter().map(|f| f.path.clone()).collect::<HashSet<_>>();
        // The local commit diff lists a rename as two rows.
        assert_eq!(paths(&remote), paths(&local).into_iter().filter(|p| !p.starts_with("moved/")).collect());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn remote_diff_reads_the_same_whatever_the_git_config_of_the_host() {
        let dir = diff_test_repo("host-config");
        let sub = dir.join("app/sub");
        std::fs::create_dir_all(&sub).unwrap();
        run_git(&sub, &["init", "-q"]);
        let commit = ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "c"];
        run_git(&sub, &commit);
        run_git(&dir, &["-c", "advice.addEmbeddedRepo=false", "add", "app/sub"]);
        commit_test_files(&dir, &[("app/f.txt", "one\n\nthree\n"), ("app/doc.bin", "a\n"), ("app/gone.txt", "g\n"), ("app/old.txt", "a\nb\nc\nd\n"), (".gitattributes", "*.bin diff=conv\n")]);
        run_git(&dir, &["checkout", "-q", "-b", "side"]);
        commit_test_files(&dir, &[("app/side.txt", "side\n")]);
        run_git(&dir, &["checkout", "-q", "-"]);
        run_git(&dir, &["-c", "user.name=T", "-c", "user.email=t@example.com", "merge", "-q", "--no-ff", "-m", "m", "side"]);
        run_git(&sub, &commit);
        run_git(&dir, &["mv", "app/old.txt", "app/moved.txt"]);
        std::fs::write(dir.join("app/f.txt"), "one\n\n3\n").unwrap();
        std::fs::write(dir.join("app/doc.bin"), "b\n").unwrap();
        run_git(&dir, &["rm", "-q", "--cached", "app/gone.txt"]);
        std::fs::write(dir.join(".git/info/exclude"), "gone.txt\n").unwrap();

        let app = dir.join("app");
        let read = || {
            let status = read_as_remote(&app, &build_remote_diff_and_status_command(app.to_str().unwrap(), "all", None)).unwrap();
            let commits = ["HEAD", "HEAD^", "HEAD^{/^init}"].map(|commit| {
                parse_git_diff_text(&read_as_remote(&app, &build_remote_commit_diff_command(app.to_str().unwrap(), commit)).unwrap())
            });
            (build_remote_file_diffs(&status, vec![], "all", None), commits)
        };
        let expected = read();
        let paths: Vec<_> = expected.0.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["app/doc.bin", "app/f.txt", "app/gone.txt", "app/moved.txt", "app/sub"]);
        assert!(expected.1.iter().all(|files| !files.is_empty()));
        assert_eq!(content_id_of(&expected.0, "app/gone.txt"), None);
        let configs = [
            ("diff.external", "true"),
            ("diff.conv.command", "true"),
            ("diff.conv.textconv", "wc -c"),
            ("diff.submodule", "log"),
            ("diff.submodule", "diff"),
            ("diff.relative", "true"),
            ("diff.suppressBlankEmpty", "true"),
            ("diff.renames", "false"),
            ("log.diffMerges", "off"),
            ("log.diffMerges", "cc"),
            ("log.showRoot", "false"),
        ];
        for (key, value) in configs {
            run_git(&dir, &["config", key, value]);
            assert_eq!(read(), expected, "{key}={value}");
            run_git(&dir, &["config", "--unset", key]);
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn a_file_staged_as_deleted_has_the_deleted_id_only_once_off_the_disk() {
        let dir = diff_test_repo("deleted-on-disk");
        let folder = dir.to_str().unwrap();
        let names = ["back é.txt", "folder", "gone.txt", "ignored.txt", "link.txt"];
        commit_test_files(&dir, &names.map(|name| (name, "one\n")));
        for name in names {
            std::fs::remove_file(dir.join(name)).unwrap();
            stage_git_file_blocking(folder, name).unwrap();
        }
        std::fs::write(dir.join("back é.txt"), "two\n").unwrap();
        std::fs::write(dir.join("ignored.txt"), "two\n").unwrap();
        std::fs::create_dir(dir.join("folder")).unwrap();
        std::os::unix::fs::symlink("nowhere", dir.join("link.txt")).unwrap();
        std::fs::write(dir.join(".git/info/exclude"), "ignored.txt\n").unwrap();

        let files = assert_remote_diff_matches_local(&dir);
        for name in ["folder", "gone.txt"] {
            assert_eq!(content_id_of(&files, name), Some("0".repeat(40)), "{name}");
        }
        for name in ["back é.txt", "ignored.txt", "link.txt"] {
            assert_eq!(content_id_of(&files, name), None, "{name}");
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn remote_untracked_files_read_unusual_names_and_links_like_the_local_ones() {
        use std::os::unix::fs::symlink;
        let dir = diff_test_repo("untracked-names");
        for name in UNUSUAL_NAMES {
            std::fs::create_dir_all(dir.join(name).parent().unwrap()).unwrap();
            std::fs::write(dir.join(name), format!("new {name}\n")).unwrap();
        }
        std::fs::write(dir.join("two\n===ATELIER_UNTRACKED===\nlines"), "new\n").unwrap();
        assert!(std::process::Command::new("mkfifo").arg(dir.join(".git/pipe")).status().unwrap().success());
        for (name, target) in
            [("0 stdin", "/dev/stdin"), ("0 pipe", ".git/pipe"), ("0 folder", ".git"), ("0 broken", "not here"), ("0 file", "tracked.txt")]
        {
            symlink(target, dir.join(name)).unwrap();
        }

        let files = assert_remote_diff_matches_local(&dir);
        assert_eq!(files.len(), UNUSUAL_NAMES.len() + 6);
        assert_eq!(content_id_of(&files, "0 file"), blob_id(b"tracked.txt"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn a_submodule_or_a_move_out_of_the_folder_is_not_given_another_id() {
        let dir = diff_test_repo("submodule-id");
        let sub = dir.join("sub");
        std::fs::create_dir(&sub).unwrap();
        run_git(&sub, &["init", "-q"]);
        let commit = |dir: &Path| run_git(dir, &["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "c"]);
        commit(&sub);
        run_git(&dir, &["add", "sub"]);
        commit(&dir);
        commit(&sub);
        let files = read_git_diff_blocking(dir.to_str().unwrap(), "all").unwrap().files;
        assert_eq!(content_id_of(&files, "sub"), None);

        commit_test_files(&dir, &[("app/moved.txt", "one\ntwo\nthree\n")]);
        std::fs::rename(dir.join("app/moved.txt"), dir.join("moved.txt")).unwrap();
        run_git(&dir, &["add", "-A", "app", "moved.txt"]);
        std::fs::create_dir_all(dir.join("app")).unwrap();
        let moved_id = || content_id_of(&read_git_diff_blocking(dir.join("app").to_str().unwrap(), "all").unwrap().files, "app/moved.txt");
        assert_eq!(moved_id(), Some("0".repeat(40)));
        std::fs::write(dir.join("app/moved.txt"), "again\n").unwrap();
        assert_eq!(moved_id(), None);
        std::fs::remove_dir_all(&dir).ok();
    }

    // A branch whose work is committed, partly committed, staged, unstaged and untracked.
    fn branch_repo(tag: &str) -> (std::path::PathBuf, CommitId) {
        let dir = diff_test_repo(tag);
        disable_autocrlf(&git2::Repository::open(&dir).unwrap());
        let long: String = (1..=20).map(|n| format!("line {n}\n")).collect();
        let names = ["committed.txt", "partly.txt", "unstaged.txt", "undone.txt", "old name.txt", "gone.txt", "kept on disk.txt"];
        let contents: Vec<String> = names.iter().map(|name| format!("{long}{name}\n")).collect();
        let files: Vec<(&str, &str)> = names.iter().copied().zip(contents.iter().map(String::as_str)).collect();
        commit_test_files(&dir, &files);
        let base = git2::Repository::open(&dir).unwrap().head().unwrap().target().unwrap().to_string();

        let edited = |path: &str, line: usize, text: &str| {
            let content = std::fs::read_to_string(dir.join(path)).unwrap();
            std::fs::write(dir.join(path), content.replace(&format!("line {line}\n"), text)).unwrap();
        };
        let write = |path: &str, content: &str| std::fs::write(dir.join(path), content).unwrap();
        let git = |args: &[&str]| crate::commands::git_test_support::run_git(&dir, args);
        edited("committed.txt", 5, "committed\n");
        edited("partly.txt", 5, "committed\n");
        edited("undone.txt", 5, "committed\n");
        write("added.txt", "committed\n");
        std::fs::rename(dir.join("old name.txt"), dir.join("new name.txt")).unwrap();
        std::fs::remove_file(dir.join("gone.txt")).unwrap();
        git(&["add", "-A"]);
        git(&["rm", "-q", "--cached", "kept on disk.txt"]);
        git(&["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-m", "work"]);
        edited("partly.txt", 15, "unstaged\n");
        edited("unstaged.txt", 5, "unstaged\n");
        write("added.txt", "committed\nunstaged\n");
        write("undone.txt", &format!("{long}undone.txt\n"));
        write("untracked.txt", "untracked\n");
        write("staged.txt", "staged\n");
        git(&["add", "staged.txt"]);
        (dir, CommitId::parse(&base).unwrap())
    }

    fn added_lines(file: &FileDiff) -> Vec<&str> {
        file.hunks.iter().flat_map(|h| &h.lines).filter(|l| l.origin == '+').map(|l| l.content.as_str()).collect()
    }

    fn assert_counts_from_the_base(files: &[FileDiff]) {
        let rows: Vec<(&str, &str, Vec<&str>)> = [
            ("added.txt", "A", vec!["committed", "unstaged"]),
            ("committed.txt", "M", vec!["committed"]),
            ("gone.txt", "D", vec![]),
            ("new name.txt", "R", vec![]),
            ("partly.txt", "M", vec!["committed", "unstaged"]),
            ("staged.txt", "A", vec!["staged"]),
            ("unstaged.txt", "M", vec!["unstaged"]),
            ("untracked.txt", "?", vec!["untracked"]),
        ]
        .into();
        let mut found: Vec<_> = files
            .iter()
            .filter(|f| f.path != "kept on disk.txt")
            .map(|f| (f.path.as_str(), f.status.as_str(), added_lines(f)))
            .collect();
        found.sort();
        assert_eq!(found, rows);
        assert!(files.iter().all(|f| !f.staged && !f.partly_staged));
        assert_eq!(files.iter().filter(|f| f.path == "kept on disk.txt").count(), 1);
        assert_ne!(content_id_of(files, "kept on disk.txt"), Some("0".repeat(40)));
    }

    #[test]
    fn local_diff_from_a_base_shows_committed_and_uncommitted_work() {
        let (dir, base) = branch_repo("base-local");
        let diff = read_git_diff_from(dir.to_str().unwrap(), "all", Some(&base)).unwrap();
        assert_counts_from_the_base(&diff.files);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn remote_diff_from_a_base_shows_committed_and_uncommitted_work() {
        let (dir, base) = branch_repo("base-remote");
        let folder = dir.to_str().unwrap();
        let text = read_as_remote(&dir, &build_remote_diff_and_status_command(folder, "all", Some(&base))).unwrap();
        let (untracked, error) = untracked_files_from(Ok(output_as_remote(&dir, &build_remote_untracked_command(folder))));
        assert_eq!(error, None);
        let remote = build_remote_file_diffs(&text, untracked, "all", Some(&base));
        assert_counts_from_the_base(&remote);
        for file in read_git_diff_from(folder, "all", Some(&base)).unwrap().files.iter().filter(|f| f.path != "kept on disk.txt") {
            // Git prints no id for a rename alone.
            if file.status != "R" {
                assert_eq!(content_id_of(&remote, &file.path), file.content_id, "{}", file.path);
            }
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_base_that_is_not_a_full_commit_id_is_rejected() {
        let id = "a".repeat(40);
        assert!(parse_base("all", Some(id.clone())).unwrap().is_some());
        assert!(parse_base("all", None).unwrap().is_none());
        for scope in ["staged", "unstaged"] {
            assert!(parse_base(scope, Some(id.clone())).is_err(), "{scope}");
        }
        let cases = ["", "HEAD", "abc1234", "--output=/tmp/x", &"a".repeat(41), &"g".repeat(40), &format!("{}\n", "a".repeat(39)), &format!("{id}; touch x"), &format!("{}..", "a".repeat(38))];
        for base in cases {
            assert!(parse_base("all", Some(base.to_string())).is_err(), "{base:?}");
            let local = tauri::async_runtime::block_on(read_git_diff("/nowhere".into(), None, Some(base.to_string())));
            let remote = tauri::async_runtime::block_on(read_remote_git_diff("no-such-host".into(), "/nowhere".into(), None, Some(base.to_string())));
            for result in [local, remote] {
                assert_eq!(result.unwrap_err().message, "invalid commit id", "{base:?}");
            }
        }
    }

    #[test]
    fn a_base_that_is_not_in_the_repository_is_an_error() {
        let dir = diff_test_repo("base-missing");
        let base = CommitId::parse(&"1".repeat(40)).unwrap();
        assert!(read_git_diff_from(dir.to_str().unwrap(), "all", Some(&base)).is_err());
        #[cfg(unix)]
        assert!(read_as_remote(&dir, &build_remote_diff_and_status_command(dir.to_str().unwrap(), "all", Some(&base))).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
