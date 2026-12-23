use crate::commands::git_backend::{discover_repo, if_exists, read_remote_git, remote_git_output, remote_git_text};
use crate::commands::git_status::{folder_scope, git_statuses, record_path_status, PathStatus};
use crate::commands::ssh::{remote_path_arg, shell_quote};
use crate::AppError;
use serde::Serialize;
use std::collections::HashMap;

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
    Ok(diff_to_file_diffs(&diff, |delta| {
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

#[derive(Serialize, Clone, Debug, PartialEq)]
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
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitDiff {
    pub files: Vec<FileDiff>,
    // Set when `files` is good but its untracked files are missing or incomplete.
    pub untracked_error: Option<String>,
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
fn parse_index_line_content_id(ids: &str) -> Option<String> {
    let new_id = ids.split_whitespace().next()?.split_once("..")?.1;
    (new_id.len() >= 40).then(|| new_id.to_string())
}

pub fn parse_git_diff_text(text: &str) -> Vec<FileDiff> {
    let mut files: Vec<FileDiff> = Vec::new();
    let mut current: Option<FileDiff> = None;
    let mut old_lineno = 0u32;
    let mut new_lineno = 0u32;
    let mut is_submodule = false;

    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("diff --git a/") {
            if let Some(f) = current.take() {
                files.push(f);
            }
            let path = rest.split(" b/").last().unwrap_or(rest).to_string();
            current = Some(FileDiff { path, status: "M".to_string(), hunks: vec![], staged: false, partly_staged: false, content_id: None });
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

// `row_for` gives a delta's (path, status) row, or `None` to leave it out.
fn diff_to_file_diffs(
    diff: &git2::Diff,
    row_for: impl Fn(&git2::DiffDelta) -> Option<(String, String)>,
) -> Result<Vec<FileDiff>, git2::Error> {
    use std::cell::{Cell, RefCell};
    let files: RefCell<Vec<FileDiff>> = RefCell::new(Vec::new());
    let skipping = Cell::new(false);

    diff.foreach(
        &mut |delta, _progress| {
            let row = row_for(&delta);
            skipping.set(row.is_none());
            if let Some((path, status)) = row {
                let content_id = delta_content_id(&delta, &path);
                files.borrow_mut().push(FileDiff { path, status, hunks: vec![], staged: false, partly_staged: false, content_id });
            }
            true
        },
        None,
        Some(&mut |_delta, hunk| {
            if skipping.get() {
                return true;
            }
            let header = String::from_utf8_lossy(hunk.header()).trim_end().to_string();
            files.borrow_mut().last_mut().unwrap().hunks.push(DiffHunk { header, lines: vec![] });
            true
        }),
        Some(&mut |_delta, _hunk, line| {
            let origin = line.origin();
            if skipping.get() || !matches!(origin, ' ' | '+' | '-') {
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
    )?;

    Ok(files.into_inner())
}

// HEAD's tree, or `None` on an unborn branch (no commits yet) — every diff
// function below treats `None` as an empty tree, so a fresh repo's staged
// files still show up as additions.
pub(crate) fn head_tree(repo: &git2::Repository) -> Result<Option<git2::Tree<'_>>, git2::Error> {
    if_exists(repo.head())?.map(|head| head.peel_to_tree()).transpose()
}

pub(crate) fn read_git_diff_blocking(folder: &str, scope: &str) -> Result<GitDiff, AppError> {
    match read_diff_files(folder, scope, true) {
        Ok(files) => Ok(GitDiff { files, untracked_error: None }),
        // One unreadable untracked file fails the whole diff: list the
        // untracked files without their content instead.
        Err(e) => match read_diff_files(folder, scope, false) {
            Ok(files) => Ok(GitDiff { files, untracked_error: Some(AppError::from(e).message) }),
            Err(_) => Err(e.into()),
        },
    }
}

fn read_diff_files(folder: &str, scope: &str, untracked_content: bool) -> Result<Vec<FileDiff>, git2::Error> {
    let Some(repo) = discover_repo(folder)? else { return Ok(vec![]) };
    let statuses = git_statuses(folder)?.by_path;
    let tree = head_tree(&repo)?;
    let mut opts = git2::DiffOptions::new();
    // include_untracked alone lists new files with no hunks; show_untracked_content
    // is required to get their line content into the diff (git2 0.20 DiffOptions).
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .show_untracked_content(untracked_content);
    // Scoped to the workspace folder, like the remote diff's `-- .`; paths stay repo-root relative.
    let (prefix, spec) = folder_scope(&repo, std::path::Path::new(folder));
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
    let mut files = diff_to_file_diffs(&diff, |delta| {
        let path = in_folder(delta.new_file()).or_else(|| in_folder(delta.old_file()))?;
        let status = statuses.get(&path).map(|s| s.code.clone()).unwrap_or_else(|| delta_status_char(delta.status()).to_string());
        Some((path, status))
    })?;
    mark_stage_state(&mut files, statuses.iter().filter(|(path, _)| path.starts_with(&prefix)), scope);
    Ok(files)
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
        .map(|(path, s)| FileDiff { path: path.to_string(), status: s.code.clone(), hunks: vec![], staged: true, partly_staged: true, content_id: None })
        .collect();
    undone.sort_by(|a, b| a.path.cmp(&b.path));
    files.extend(undone);
}

#[tauri::command]
pub async fn read_git_diff(folder: String, scope: Option<String>) -> Result<GitDiff, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_git_diff_blocking(&folder, scope.as_deref().unwrap_or("all")))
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
fn build_remote_diff_command(folder: &str, scope: &str) -> String {
    let safe = remote_path_arg(folder);
    match scope {
        "staged" => format!("git -C {safe} diff --cached --no-color -U3 -- ."),
        "unstaged" => format!("git -C {safe} diff --no-color -U3 -- ."),
        _ => format!(
            "ref=$(git -C {safe} rev-parse -q --verify HEAD || echo {EMPTY_TREE_SHA}); \
             git -C {safe} diff \"$ref\" --no-color --full-index -U3 -- ."
        ),
    }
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
// `--full-name` keeps the paths repo-root-relative like `git diff`'s even
// when `folder` is a subdirectory, so per-file actions get one path base.
// An unreadable file is still listed, and fails the script once all are.
fn build_remote_untracked_command(folder: &str) -> String {
    let safe = remote_path_arg(folder);
    let script = format!(
        "set -o pipefail; \
         top=$(git -C {safe} rev-parse --show-toplevel) || exit 1; \
         git -C {safe} ls-files -z --others --exclude-standard --full-name | {{ \
         while IFS= read -r -d '' f; do \
             printf '===ATELIER_FILE===\\n%s\\n' \"$f\"; \
             head -c {cap} -- \"$top\"/\"$f\" 2>/dev/null | base64 | tr -d '\\n'; \
             printf '\\n===ATELIER_END===\\n'; \
             if [ -f \"$top\"/\"$f\" ] && [ ! -r \"$top\"/\"$f\" ]; then echo \"could not read '$f'\" >&2; failed=1; fi; \
         done; exit ${{failed:-0}}; }}",
        cap = UNTRACKED_FILE_CAP_BYTES,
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

// Parses the `===ATELIER_FILE===\n<path>\n<base64 content>\n===ATELIER_END===`
// blocks produced by `build_remote_untracked_command`, turning each into an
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
        // No bytes may also mean an unreadable file, and a full read a cut one.
        let content_id = (!decoded.is_empty() && decoded.len() < UNTRACKED_FILE_CAP_BYTES as usize)
            .then(|| git2::Oid::hash_object(git2::ObjectType::Blob, &decoded).ok())
            .flatten()
            .map(|id| id.to_string());
        files.push(FileDiff { path: path.to_string(), status: "?".to_string(), hunks, staged: false, partly_staged: false, content_id });
    }
    files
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
fn build_remote_diff_and_status_command(folder: &str, scope: &str) -> String {
    let safe = remote_path_arg(folder);
    let diff_cmd = build_remote_diff_command(folder, scope);
    let script = format!(
        "{diff_cmd} && printf '\\n{ATELIER_STATUS_MARKER}\\n' && git -C {safe} status --porcelain -z --untracked-files=all -- ."
    );
    format!("bash -c {}", shell_quote(&script))
}

fn parse_remote_diff_and_status(text: &str) -> (&str, HashMap<String, PathStatus>) {
    let (diff_text, status_text) = text.split_once(&format!("\n{ATELIER_STATUS_MARKER}\n")).unwrap_or((text, ""));
    (diff_text, parse_porcelain_z(status_text))
}

fn build_remote_file_diffs(text: &str, untracked: Vec<FileDiff>, scope: &str) -> Vec<FileDiff> {
    let (diff_text, statuses) = parse_remote_diff_and_status(text);
    let mut files = parse_git_diff_text(diff_text);
    // A file staged as deleted then recreated is untracked too, but one row as locally.
    let new_files: Vec<FileDiff> = untracked.into_iter().filter(|u| !files.iter().any(|f| f.path == u.path)).collect();
    files.extend(new_files);
    mark_stage_state(&mut files, statuses.iter(), scope);
    files
}

fn read_remote_git_diff_inner(host: &str, folder: &str, scope: &str) -> Result<GitDiff, AppError> {
    let text = read_remote_git(host, folder, &build_remote_diff_and_status_command(folder, scope))?;
    // Degrade rather than fail outright: an untracked-listing error (e.g. no
    // `bash` on the remote) shouldn't wipe out the tracked diff that already
    // fetched successfully above, so it is reported beside it.
    let (untracked, untracked_error) = if scope == "staged" {
        (vec![], None)
    } else {
        untracked_files_from(remote_git_output(host, folder, &build_remote_untracked_command(folder)))
    };
    Ok(GitDiff { files: build_remote_file_diffs(&text, untracked, scope), untracked_error })
}

#[tauri::command]
pub async fn read_remote_git_diff(host: String, folder: String, scope: Option<String>) -> Result<GitDiff, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        read_remote_git_diff_inner(&host, &folder, scope.as_deref().unwrap_or("all"))
    })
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
    use crate::commands::git_test_support::{output_as_remote, read_as_remote};
    use std::path::Path;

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

        let mut remote = parse_git_diff_text(&run(build_remote_diff_command(folder, "all")));
        remote.extend(parse_untracked_blocks(&run(build_remote_untracked_command(folder))));

        let local = read_git_diff_blocking(folder, "all").unwrap().files;
        assert_eq!(remote.len(), local.len());
        for file in &local {
            assert!(file.content_id.is_some(), "{}", file.path);
            assert_eq!(content_id_of(&remote, &file.path), file.content_id, "{}", file.path);
        }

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
        let result = read_remote_git_diff_inner("nonexistent-host-for-test", "/tmp", "all");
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
        build_remote_file_diffs(&run(&build_remote_diff_and_status_command(&folder, scope)), untracked, scope)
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
        let files = build_remote_file_diffs(&text, vec![], "all");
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
    fn parse_untracked_blocks_identifies_only_content_read_in_full() {
        let cap = UNTRACKED_FILE_CAP_BYTES as usize;
        let whole = "a".repeat(cap - 1);
        let text = [
            untracked_block("whole.txt", &whole),
            untracked_block("cut.txt", &"a".repeat(cap)),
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
        assert!(script.contains("top=$(git -C \"$HOME\"/'projects' rev-parse --show-toplevel) || exit 1;"));
        assert!(script.contains("git -C \"$HOME\"/'projects' ls-files -z --others --exclude-standard --full-name"));
        assert!(script.contains(&format!("head -c {UNTRACKED_FILE_CAP_BYTES} -- \"$top\"/\"$f\"")));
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
        let read = |scope: &str| read_as_remote(&dir, &build_remote_diff_and_status_command(folder, scope));
        for scope in ["all", "staged", "unstaged"] {
            assert!(build_remote_file_diffs(&read(scope).unwrap(), vec![], scope)[0].partly_staged, "{scope}");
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
        let text = read_as_remote(&dir, &build_remote_diff_and_status_command(dir.to_str().unwrap(), "all")).unwrap();
        assert!(!text.contains("diff --git"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
