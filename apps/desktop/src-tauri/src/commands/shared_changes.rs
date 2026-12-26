use crate::commands::git_backend::{discover_repo, if_exists, remote_git_output, remote_git_text};
use crate::commands::git_diff::{is_undone, parse_diff_header_path, parse_index_line_content_id, unquote_git_path, CommitId, DIFF_CONFIG, DIFF_TEXT_ARGS};
use crate::commands::ssh::{remote_path_arg, shell_quote};
use crate::AppError;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

// Almost every branch changes these, and a package manager writes them again after a merge.
const LOCK_FILES: [&str; 21] = [
    "Cargo.lock",
    "Gemfile.lock",
    "Pipfile.lock",
    "Podfile.lock",
    "bun.lock",
    "bun.lockb",
    "composer.lock",
    "deno.lock",
    "flake.lock",
    "go.sum",
    "gradle.lockfile",
    "mix.lock",
    "npm-shrinkwrap.json",
    "package-lock.json",
    "packages.lock.json",
    "pdm.lock",
    "pnpm-lock.yaml",
    "poetry.lock",
    "pubspec.lock",
    "uv.lock",
    "yarn.lock",
];

fn is_lock_file(path: &str) -> bool {
    LOCK_FILES.contains(&path.rsplit('/').next().unwrap_or(path))
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SharedFile {
    /// Relative to the repository root. The two differ when one side renamed the file.
    pub left_path: String,
    pub right_path: String,
    /// Both sides change the same or adjacent lines, or the file as a whole, so git will report a conflict.
    pub overlaps: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SharedChanges {
    /// The commit that both sides are compared with.
    pub base: CommitId,
    /// `None` when no branch is checked out.
    pub left_branch: Option<String>,
    pub right_branch: Option<String>,
    pub files: Vec<SharedFile>,
}

// The lines of the base that a change replaces, counted from 0. None for an insertion.
#[derive(Debug, PartialEq)]
struct Hunk {
    start: u32,
    len: u32,
    added: Vec<u8>,
}

#[derive(Debug, PartialEq)]
enum Edit {
    // Added, deleted or changed to another type: there are no lines to compare.
    Whole,
    // Empty when only the name or the mode changed.
    Lines(Vec<Hunk>),
}

#[derive(Debug, PartialEq)]
struct Change {
    base_path: Option<String>,
    path: String,
    /// Blob id after the change, all zeros once deleted. `None` when it is not known.
    content_id: Option<String>,
    edit: Edit,
}

impl Change {
    // Content that differs without any line to show for it is binary.
    fn edited(base_path: String, path: String, content_id: Option<String>, content_changed: bool, mut hunks: Vec<Hunk>) -> Self {
        if hunks.is_empty() && content_changed {
            hunks.push(Hunk { start: 0, len: u32::MAX, added: content_id.clone().unwrap_or_default().into_bytes() });
        }
        Change { base_path: Some(base_path), path, content_id, edit: Edit::Lines(hunks) }
    }

    fn leaves_the_same_file_as(&self, other: &Change) -> bool {
        let unchanged = |change: &Change| matches!(&change.edit, Edit::Lines(hunks) if hunks.is_empty());
        self.path == other.path
            && ((self.content_id.is_some() && self.content_id == other.content_id)
                || (self.base_path == other.base_path && unchanged(self) && unchanged(other)))
    }

    fn conflicts_with(&self, other: &Change) -> bool {
        let is_renamed = |change: &Change| change.base_path.as_ref() != Some(&change.path);
        if self.base_path != other.base_path || (self.path != other.path && is_renamed(self) && is_renamed(other)) {
            return true;
        }
        match (&self.edit, &other.edit) {
            (Edit::Lines(left), Edit::Lines(right)) => hunks_overlap(left, right),
            _ => true,
        }
    }
}

// Like git's own merge: hunks that touch conflict, unless they are the same on both sides.
fn hunks_overlap(left: &[Hunk], right: &[Hunk]) -> bool {
    let (mut left, mut right) = (left.iter().peekable(), right.iter().peekable());
    while let (Some(l), Some(r)) = (left.peek(), right.peek()) {
        if l.start.saturating_add(l.len) < r.start {
            left.next();
        } else if r.start.saturating_add(r.len) < l.start {
            right.next();
        } else if l == r {
            left.next();
            right.next();
        } else {
            return true;
        }
    }
    false
}

// Git prints a change of type as a deletion and then an addition.
fn join_changes_of_one_path(changes: Vec<Change>) -> Vec<Change> {
    let mut joined: Vec<Change> = Vec::with_capacity(changes.len());
    let mut index_of: HashMap<String, usize> = HashMap::new();
    for change in changes {
        match index_of.get(&change.path) {
            Some(&index) => {
                let previous = &mut joined[index];
                previous.edit = Edit::Whole;
                previous.base_path = previous.base_path.take().or(change.base_path);
                previous.content_id = change.content_id.filter(|id| !is_zero_id(id)).or(previous.content_id.take());
            }
            None => {
                index_of.insert(change.path.clone(), joined.len());
                joined.push(change);
            }
        }
    }
    joined
}

// Without a content id: whatever the file holds now, no line of it is settled.
fn conflicted(path: String) -> Change {
    Change { base_path: Some(path.clone()), path, content_id: None, edit: Edit::Whole }
}

fn is_zero_id(id: &str) -> bool {
    id.bytes().all(|b| b == b'0')
}

fn shared_files(left: Vec<Change>, right: Vec<Change>) -> Vec<SharedFile> {
    let (left, right) = (join_changes_of_one_path(left), join_changes_of_one_path(right));
    let by_path: HashMap<&str, &Change> = right.iter().map(|c| (c.path.as_str(), c)).collect();
    let by_base: HashMap<&str, &Change> = right.iter().filter_map(|c| Some((c.base_path.as_deref()?, c))).collect();
    let mut files = Vec::new();
    for change in &left {
        let same_base = change.base_path.as_deref().and_then(|base| by_base.get(base).copied());
        let same_path = by_path.get(change.path.as_str()).copied().filter(|c| !same_base.is_some_and(|b| std::ptr::eq(b, *c)));
        for other in same_base.into_iter().chain(same_path).filter(|other| !change.leaves_the_same_file_as(other)) {
            files.push(SharedFile {
                left_path: change.path.clone(),
                right_path: other.path.clone(),
                overlaps: change.conflicts_with(other),
            });
        }
    }
    files.sort_by(|a, b| (&a.left_path, &a.right_path).cmp(&(&b.left_path, &b.right_path)));
    files
}

struct Worktree {
    repo: git2::Repository,
    root: std::path::PathBuf,
    common_dir: std::path::PathBuf,
}

fn open_worktree(folder: &str) -> Result<Option<Worktree>, AppError> {
    let Some(repo) = discover_repo(folder)? else { return Ok(None) };
    let Some(root) = repo.workdir().map(std::fs::canonicalize).transpose()? else { return Ok(None) };
    let common_dir = std::fs::canonicalize(repo.commondir())?;
    Ok(Some(Worktree { repo, root, common_dir }))
}

fn diff_since<'a>(repo: &'a git2::Repository, base: git2::Oid) -> Result<git2::Diff<'a>, git2::Error> {
    let mut opts = git2::DiffOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .show_untracked_content(true)
        .context_lines(0)
        .interhunk_lines(0);
    let mut diff = repo.diff_tree_to_workdir_with_index(Some(&repo.find_commit(base)?.tree()?), Some(&mut opts))?;
    diff.find_similar(Some(git2::DiffFindOptions::new().renames(true)))?;
    Ok(diff)
}

struct Delta {
    index: usize,
    status: git2::Delta,
    old_path: String,
    path: String,
}

// Only names, so that no content is read for a file that the other side left alone.
fn deltas_of(diff: &git2::Diff) -> Vec<Delta> {
    let path_of = |file: git2::DiffFile| file.path().map(|p| p.to_string_lossy().into_owned());
    diff.deltas()
        .enumerate()
        .filter_map(|(index, delta)| {
            let path = path_of(delta.new_file()).or_else(|| path_of(delta.old_file()))?;
            let old_path = path_of(delta.old_file()).unwrap_or_else(|| path.clone());
            Some(Delta { index, status: delta.status(), old_path, path })
        })
        // A trailing slash is another repository inside this one.
        .filter(|delta| !is_lock_file(&delta.path) && !delta.path.ends_with('/'))
        .collect()
}

fn paths_of(deltas: &[Delta]) -> HashSet<&str> {
    deltas.iter().flat_map(|d| [d.old_path.as_str(), d.path.as_str()]).collect()
}

// `None` when the worktree undoes what is committed or staged.
fn read_change(diff: &git2::Diff, delta: &Delta) -> Result<Option<Change>, git2::Error> {
    use git2::Delta as D;
    let patch = git2::Patch::from_diff(diff, delta.index)?;
    // Only now, as loading the content is what fills the id in.
    if diff.get_delta(delta.index).is_some_and(|delta| is_undone(&delta)) {
        return Ok(None);
    }
    let (old_id, new_id) = diff.get_delta(delta.index).map_or((git2::Oid::zero(), git2::Oid::zero()), |d| (d.old_file().id(), d.new_file().id()));
    let content_id = (delta.status == D::Deleted || !new_id.is_zero()).then(|| new_id.to_string());
    let (path, base_path) = (delta.path.clone(), delta.old_path.clone());
    Ok(Some(match delta.status {
        D::Added | D::Untracked => Change { base_path: None, path, content_id, edit: Edit::Whole },
        D::Conflicted => conflicted(path),
        D::Deleted | D::Typechange => Change { base_path: Some(base_path), path, content_id, edit: Edit::Whole },
        _ => {
            let hunks = patch.as_ref().map(read_hunks).transpose()?.unwrap_or_default();
            Change::edited(base_path, path, content_id, old_id != new_id, hunks)
        }
    }))
}

fn read_hunks(patch: &git2::Patch) -> Result<Vec<Hunk>, git2::Error> {
    let mut hunks = Vec::new();
    for index in 0..patch.num_hunks() {
        let (header, line_count) = patch.hunk(index)?;
        let mut hunk = hunk_at(header.old_start(), header.old_lines());
        for line in 0..line_count {
            let line = patch.line_in_hunk(index, line)?;
            if line.origin() == '+' {
                hunk.added.extend_from_slice(line.content());
            }
        }
        hunks.push(hunk);
    }
    Ok(hunks)
}

// Git numbers an insertion by the line before it, and other changes by their first line.
fn hunk_at(old_start: u32, old_lines: u32) -> Hunk {
    let start = if old_lines == 0 { old_start } else { old_start.saturating_sub(1) };
    Hunk { start, len: old_lines, added: Vec::new() }
}

pub(crate) fn read_shared_changes_blocking(left: &str, right: &str) -> Result<Option<SharedChanges>, AppError> {
    let (Some(left), Some(right)) = (open_worktree(left)?, open_worktree(right)?) else { return Ok(None) };
    if left.common_dir != right.common_dir || left.root == right.root {
        return Ok(None);
    }
    let (Some(left_head), Some(right_head)) = (if_exists(left.repo.head())?, if_exists(right.repo.head())?) else { return Ok(None) };
    let commits = (left_head.peel_to_commit()?.id(), right_head.peel_to_commit()?.id());
    let Some(base) = if_exists(left.repo.merge_base(commits.0, commits.1))? else { return Ok(None) };

    let (left_diff, right_diff) = (diff_since(&left.repo, base)?, diff_since(&right.repo, base)?);
    let (left_deltas, right_deltas) = (deltas_of(&left_diff), deltas_of(&right_diff));
    let read_side = |diff: &git2::Diff, deltas: &[Delta], others: &[Delta]| -> Result<Vec<Change>, git2::Error> {
        let others = paths_of(others);
        let mut changes = Vec::new();
        for delta in deltas.iter().filter(|d| others.contains(d.path.as_str()) || others.contains(d.old_path.as_str())) {
            changes.extend(read_change(diff, delta)?);
        }
        Ok(changes)
    };
    let branch_of = |head: &git2::Reference| head.shorthand().filter(|_| head.is_branch()).map(str::to_string);
    Ok(Some(SharedChanges {
        base: CommitId::parse(&base.to_string())?,
        left_branch: branch_of(&left_head),
        right_branch: branch_of(&right_head),
        files: shared_files(
            read_side(&left_diff, &left_deltas, &right_deltas)?,
            read_side(&right_diff, &right_deltas, &left_deltas)?,
        ),
    }))
}

#[tauri::command]
pub async fn read_shared_changes(left: String, right: String) -> Result<Option<SharedChanges>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_shared_changes_blocking(&left, &right)).await.map_err(AppError::io)?
}

const NOT_COMPARABLE: &str = "not comparable";
const SIDE_MARKER: &str = "===ATELIER_SIDE===";
const UNMERGED_MARKER: &str = "===ATELIER_UNMERGED===";
const UNTRACKED_MARKER: &str = "===ATELIER_UNTRACKED===";

const UNMERGED_ARGS: &str = "--no-ext-diff --name-only --ignore-submodules=dirty --diff-filter=U -z";

// Reads both sides' changed names, split by a `/` line, and prints those of side
// `want` that the other side changed too, a rename with its old name. Each side is
// `git diff --name-status`, an empty line, then its untracked and unmerged files, one field a line.
const PICK_SHARED_AWK: &str = r#"function add(o, p) { n++; s[n] = side; b[n] = o; t[n] = p; seen[side, p] = 1; if (o != "") seen[side, o] = 1 } BEGIN { side = 1 } $0 == "/" { side = 2; others = 0; need = 0; next } others { if ($0 != "" && substr($0, length($0)) != "/") add("", $0); next } need == 0 { if ($0 == "") others = 1; else need = ($0 ~ /^[RC]/) ? 2 : 1; next } need == 2 { old = $0; need = 1; next } { add(old, $0); old = ""; need = 0 } END { for (i = 1; i <= n; i++) if (s[i] == want && (((3 - want, t[i]) in seen) || ((3 - want, b[i]) in seen))) { if (b[i] != "") print b[i]; print t[i] } }"#;

// The remote twin of `read_shared_changes_blocking`, in one round trip. Names are
// handled one a line, with \001 for a line break inside one, as awk and `read`
// can't hold a NUL everywhere. Only files changed on both sides are diffed. For
// each side it prints the diff, the unmerged paths, each ended by \0, a
// `<path>\0<tag>\0` record for each untracked file, then an empty one and the blob ids of the records tagged `f`, in the same order.
// `hash-object --stdin-paths` can't take a path that starts with a quote or ends
// with a carriage return, so such a record holds its own id.
fn build_remote_shared_changes_command(left: &str, right: &str) -> String {
    let excluded: String = LOCK_FILES.iter().map(|name| format!(" ':(exclude,glob)**/{name}'")).collect();
    let script = format!(
        "set -o pipefail; unset CDPATH; export GIT_OPTIONAL_LOCKS=0; \
         none() {{ echo '{NOT_COMPARABLE}'; exit 0; }}; \
         root() {{ inside=$(git -C \"$1\" rev-parse --is-inside-work-tree) || return; \
             [ \"$inside\" != true ] || git -C \"$1\" rev-parse --show-toplevel; }}; \
         common() {{ dir=$(git -C \"$1\" rev-parse --git-common-dir) && cd \"$1\" && cd \"$dir\" && pwd -P; }}; \
         left=$(root {left}) || exit; right=$(root {right}) || exit; \
         if [ -z \"$left\" ] || [ -z \"$right\" ] || [ \"$left\" = \"$right\" ]; then none; fi; \
         left_common=$(common \"$left\") || exit; right_common=$(common \"$right\") || exit; \
         [ \"$left_common\" = \"$right_common\" ] || none; \
         left_head=$(git -C \"$left\" rev-parse -q --verify HEAD) || none; \
         right_head=$(git -C \"$right\" rev-parse -q --verify HEAD) || none; \
         base=$(git -C \"$left\" merge-base \"$left_head\" \"$right_head\"); status=$?; \
         [ $status -ne 1 ] || none; [ $status -eq 0 ] || exit $status; \
         changes() {{ {{ git -C \"$1\" {DIFF_CONFIG} diff --no-ext-diff --ignore-submodules=dirty -M --name-status -z \"$base\" -- .{excluded} \
             && printf '\\000' && git -C \"$1\" ls-files -z --others --exclude-standard -- .{excluded} \
             && git -C \"$1\" {DIFF_CONFIG} diff {UNMERGED_ARGS} -- .{excluded}; }} | tr '\\n\\000' '\\001\\n'; }}; \
         left_names=$(changes \"$left\") || exit; right_names=$(changes \"$right\") || exit; \
         shared() {{ printf '%s\\n' \"$names\" | tr '\\n\\001' '\\000\\n' | xargs -0 env GIT_LITERAL_PATHSPECS=1 git \"$@\"; }}; \
         hashable() {{ case $2 in '\"'*|*$'\\r') return 1;; esac; [ ! -L \"$1/$2\" ] && [ -f \"$1/$2\" ]; }}; \
         side() {{ \
             printf '\\n{SIDE_MARKER}\\n%s\\n' \"$(git -C \"$1\" symbolic-ref -q --short HEAD)\"; \
             names=$(printf '%s\\n' \"$left_names\" / \"$right_names\" | awk -v want=\"$2\" {awk}) || return; \
             [ -n \"$names\" ] || return 0; \
             shared -C \"$1\" {DIFF_CONFIG} diff {DIFF_TEXT_ARGS} -U0 --inter-hunk-context=0 --full-index --ignore-submodules=dirty \"$base\" -- || return; \
             printf '\\n{UNMERGED_MARKER}\\n'; \
             shared -C \"$1\" {DIFF_CONFIG} diff {UNMERGED_ARGS} -- | tr '\\n' '\\001' || return; \
             others=$(shared -C \"$1\" ls-files -z --others --exclude-standard -- | tr '\\n\\000' '\\001\\n') || return; \
             [ -n \"$others\" ] || return 0; \
             printf '\\n{UNTRACKED_MARKER}\\n'; \
             printf '%s\\n' \"$others\" | while IFS= read -r f; do \
                 if [ -L \"$1/$f\" ]; then printf '%s\\000l%s\\000' \"$f\" \"$(readlink -n \"$1/$f\" | tr '\\n' '\\001')\"; \
                 elif hashable \"$1\" \"$f\"; then printf '%s\\000f\\000' \"$f\"; \
                 elif [ -f \"$1/$f\" ]; then printf '%s\\000i%s\\000' \"$f\" \"$(git -C \"$1\" hash-object -- \"$f\")\"; \
                 else printf '%s\\000-\\000' \"$f\"; fi; \
             done; \
             printf '\\000'; \
             printf '%s\\n' \"$others\" | while IFS= read -r f; do if hashable \"$1\" \"$f\"; then printf '%s\\n' \"$f\"; fi; done \
                 | git -C \"$1\" hash-object --stdin-paths; \
         }}; \
         echo \"$base\"; side \"$left\" 1 && side \"$right\" 2",
        left = remote_path_arg(left),
        right = remote_path_arg(right),
        awk = shell_quote(PICK_SHARED_AWK),
    );
    format!("bash -c {}", shell_quote(&script))
}

// Splits `text` at each line that is exactly `marker`. No line of a diff can be one.
fn split_at_marker<'a>(text: &'a [u8], marker: &str) -> Vec<&'a [u8]> {
    let marker = format!("\n{marker}\n").into_bytes();
    let mut parts = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.windows(marker.len()).position(|window| window == marker) {
        parts.push(&rest[..at]);
        rest = &rest[at + marker.len()..];
    }
    parts.push(rest);
    parts
}

fn parse_old_range(header: &[u8]) -> Option<(u32, u32)> {
    let header = std::str::from_utf8(header.split(|b| *b == b' ').next()?).ok()?;
    let (start, lines) = header.split_once(',').unwrap_or((header, "1"));
    Some((start.parse().ok()?, lines.parse().ok()?))
}

// Reads bytes, unlike `parse_git_diff_text`: two sides must not look the same
// because of a lost carriage return or an invalid character.
fn parse_changes(diff: &[u8]) -> Vec<Change> {
    #[derive(Default)]
    struct Entry {
        path: String,
        renamed_from: Option<String>,
        is_new: bool,
        is_deleted: bool,
        content_id: Option<String>,
        hunks: Vec<Hunk>,
    }
    fn finish(entry: Entry) -> Change {
        let Entry { path, renamed_from, is_new, is_deleted, content_id, hunks } = entry;
        if is_new || is_deleted {
            return Change { base_path: is_deleted.then(|| path.clone()), path, content_id, edit: Edit::Whole };
        }
        // Git prints the ids only when the content changed.
        let content_changed = content_id.is_some();
        Change::edited(renamed_from.unwrap_or_else(|| path.clone()), path, content_id, content_changed, hunks)
    }

    let mut changes = Vec::new();
    let mut current: Option<Entry> = None;
    for line in diff.split(|b| *b == b'\n') {
        if let Some(names) = line.strip_prefix(b"diff --git ") {
            changes.extend(current.take().map(finish));
            current = Some(Entry { path: parse_diff_header_path(&String::from_utf8_lossy(names)), ..Default::default() });
            continue;
        }
        let Some(entry) = current.as_mut() else { continue };
        if let Some(header) = line.strip_prefix(b"@@ -") {
            entry.hunks.extend(parse_old_range(header).map(|(start, lines)| hunk_at(start, lines)));
        } else if let Some(hunk) = entry.hunks.last_mut() {
            if let Some(added) = line.strip_prefix(b"+") {
                hunk.added.extend_from_slice(added);
                hunk.added.push(b'\n');
            } else if line.starts_with(b"\\") {
                // No newline at the end of the file.
                hunk.added.pop();
            }
        } else {
            let line = String::from_utf8_lossy(line);
            if line.starts_with("new file mode") {
                entry.is_new = true;
            } else if line.starts_with("deleted file mode") {
                entry.is_deleted = true;
            } else if let Some(ids) = line.strip_prefix("index ") {
                entry.content_id = parse_index_line_content_id(ids);
            } else if let Some(path) = line.strip_prefix("rename from ") {
                entry.renamed_from = Some(unquote_git_path(path));
            } else if let Some(path) = line.strip_prefix("rename to ") {
                entry.path = unquote_git_path(path);
            }
        }
    }
    changes.extend(current.map(finish));
    changes
}

// Git diffs an unmerged file like any other, or not at all when it is back at the base.
fn parse_unmerged(records: &[u8], changes: &mut Vec<Change>) {
    for path in records.split(|b| *b == 0).filter(|path| !path.is_empty()) {
        let path = String::from_utf8_lossy(path).replace('\u{1}', "\n");
        if let Some(at) = changes.iter().position(|change| change.path == path) {
            let diffed = changes.swap_remove(at);
            let renamed_from = diffed.base_path.filter(|base| *base != path);
            changes.extend(renamed_from.map(|base| Change { content_id: Some(git2::Oid::zero().to_string()), ..conflicted(base) }));
        }
        changes.push(conflicted(path));
    }
}

fn parse_untracked(records: &[u8], changes: &mut Vec<Change>) -> Result<(), AppError> {
    let incomplete = || AppError::parse("the list of untracked files is incomplete");
    let mut fields = records.split(|b| *b == 0);
    let mut untracked = Vec::new();
    loop {
        let path = fields.next().ok_or_else(incomplete)?;
        if path.is_empty() {
            break;
        }
        untracked.push((path, fields.next().ok_or_else(incomplete)?));
    }
    // Taken out of the index but kept on disk: deleted or renamed, as libgit2 lists it.
    let base_paths: HashSet<String> = changes.iter().filter_map(|c| c.base_path.clone()).collect();
    let ids = String::from_utf8_lossy(fields.next().ok_or_else(incomplete)?);
    let mut ids = ids.lines();
    for (path, tag) in untracked {
        let content_id = match tag.split_first() {
            Some((b'f', _)) => Some(ids.next().ok_or_else(incomplete)?.to_string()),
            Some((b'i', id)) if !id.is_empty() => Some(String::from_utf8_lossy(id).into_owned()),
            Some((b'l', target)) => Some(git2::Oid::hash_object(git2::ObjectType::Blob, target)?.to_string()),
            _ => None,
        };
        let path = String::from_utf8_lossy(path).replace('\u{1}', "\n");
        if !base_paths.contains(&path) {
            changes.push(Change { base_path: None, path, content_id, edit: Edit::Whole });
        }
    }
    Ok(())
}

fn parse_remote_shared_changes(text: &[u8]) -> Result<Option<SharedChanges>, AppError> {
    let parts = split_at_marker(text, SIDE_MARKER);
    let (head, left, right) = match parts[..] {
        [head, left, right] => (head, left, right),
        [only] if only.ends_with(format!("{NOT_COMPARABLE}\n").as_bytes()) => return Ok(None),
        _ => return Err(AppError::parse("the shared changes are incomplete")),
    };
    let parse_side = |side: &[u8]| -> Result<(Option<String>, Vec<Change>), AppError> {
        let end = side.iter().position(|b| *b == b'\n').unwrap_or(side.len());
        let branch = String::from_utf8_lossy(&side[..end]).into_owned();
        let parts = split_at_marker(&side[end..], UNTRACKED_MARKER);
        let (diff, unmerged) = match split_at_marker(parts[0], UNMERGED_MARKER)[..] {
            [diff, unmerged] => (diff, unmerged),
            _ => (parts[0], &[][..]),
        };
        let mut changes = parse_changes(diff);
        parse_unmerged(unmerged, &mut changes);
        if let Some(untracked) = parts.get(1) {
            parse_untracked(untracked, &mut changes)?;
        }
        Ok((Some(branch).filter(|b| !b.is_empty()), changes))
    };
    let head = String::from_utf8_lossy(head);
    let base = CommitId::parse(head.lines().last().unwrap_or_default())?;
    let ((left_branch, left), (right_branch, right)) = (parse_side(left)?, parse_side(right)?);
    Ok(Some(SharedChanges { base, left_branch, right_branch, files: shared_files(left, right) }))
}

fn remote_shared_changes_from(output: &std::process::Output) -> Result<Option<SharedChanges>, AppError> {
    // Empty for a folder that is missing or not in a repository.
    if remote_git_text(output)?.is_empty() {
        return Ok(None);
    }
    parse_remote_shared_changes(&output.stdout)
}

#[tauri::command]
pub async fn read_remote_shared_changes(host: String, left: String, right: String) -> Result<Option<SharedChanges>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        remote_shared_changes_from(&remote_git_output(&host, &left, &build_remote_shared_changes_command(&left, &right))?)
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_support::{broken_repo, commit_test_files, diff_test_repo, disable_autocrlf, run_git, unique_test_dir};
    use std::path::{Path, PathBuf};

    struct Pair {
        left: PathBuf,
        right: PathBuf,
    }

    impl Pair {
        // The main worktree and a second one, both at a commit that holds `files`.
        fn new(tag: &str, files: &[(&str, &str)]) -> Self {
            let left = diff_test_repo(tag);
            disable_autocrlf(&git2::Repository::open(&left).unwrap());
            run_git(&left, &["config", "user.name", "Test"]);
            run_git(&left, &["config", "user.email", "test@example.com"]);
            commit_test_files(&left, files);
            let right = left.with_extension("wt");
            run_git(&left, &["worktree", "add", "-q", "-b", "feat/other", right.to_str().unwrap()]);
            Pair { left, right }
        }

        fn shared(&self) -> Vec<(String, String, bool)> {
            let shared = read_both(&self.left, &self.right).unwrap().expect("comparable");
            shared.files.into_iter().map(|f| (f.left_path, f.right_path, f.overlaps)).collect()
        }

        fn same_path(&self) -> Vec<(String, bool)> {
            self.shared().into_iter().map(|(left, right, overlaps)| {
                assert_eq!(left, right);
                (left, overlaps)
            }).collect()
        }
    }

    impl Drop for Pair {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.left).ok();
            std::fs::remove_dir_all(&self.right).ok();
        }
    }

    #[cfg(unix)]
    fn read_as_remote(left: &str, right: &str) -> Result<Option<SharedChanges>, AppError> {
        let line = crate::commands::git_backend::build_remote_git_read(left, &build_remote_shared_changes_command(left, right));
        remote_shared_changes_from(&std::process::Command::new("sh").arg("-c").arg(line).output().unwrap())
    }

    // Every case is read by the local command and by the remote script, which must agree.
    fn read_both(left: &Path, right: &Path) -> Result<Option<SharedChanges>, AppError> {
        let (left, right) = (left.to_str().unwrap(), right.to_str().unwrap());
        let local = read_shared_changes_blocking(left, right);
        #[cfg(unix)]
        match (&local, read_as_remote(left, right)) {
            (Ok(local), Ok(remote)) => assert_eq!(&remote, local, "remote (left) differs from local (right)"),
            (Err(_), Err(_)) => {}
            (local, remote) => panic!("local {local:?}, remote {remote:?}"),
        }
        local
    }

    fn write(dir: &Path, path: &str, content: impl AsRef<[u8]>) {
        let file = dir.join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, content).unwrap();
    }

    fn commit_all(dir: &Path) {
        run_git(dir, &["add", "-A"]);
        run_git(dir, &["commit", "-q", "-m", "change"]);
    }

    // Twenty numbered lines, with some replaced.
    fn lines_with(changes: &[(usize, &str)]) -> String {
        (1..=20)
            .map(|n| changes.iter().find(|(line, _)| *line == n).map_or(format!("line {n}\n"), |(_, text)| text.to_string()))
            .collect()
    }

    fn overlaps(tag: &str, left: &str, right: &str) -> Vec<bool> {
        let pair = Pair::new(tag, &[("a.txt", &lines_with(&[]))]);
        write(&pair.left, "a.txt", left);
        write(&pair.right, "a.txt", right);
        let shared = pair.same_path();
        // Git's own three-way merge is the reference.
        if shared.iter().any(|(path, _)| path == "a.txt") {
            write(&pair.left, "base.tmp", lines_with(&[]));
            let merge = std::process::Command::new("git")
                .args(["merge-file", "-p", "-q"])
                .args([pair.left.join("a.txt"), pair.left.join("base.tmp"), pair.right.join("a.txt")])
                .output()
                .unwrap();
            assert_eq!(shared[0].1, !merge.status.success(), "git merge-file disagrees");
        }
        shared.into_iter().map(|(_, overlaps)| overlaps).collect()
    }

    #[test]
    fn line_ranges_overlap_when_git_would_report_a_conflict() {
        let base = lines_with(&[]);
        let changed = |changes: &[(usize, &str)]| lines_with(changes);
        for (tag, left, right, expected) in [
            ("same-line", changed(&[(5, "left\n")]), changed(&[(5, "right\n")]), vec![true]),
            ("apart", changed(&[(5, "left\n")]), changed(&[(15, "right\n")]), vec![false]),
            ("one-line-between", changed(&[(5, "left\n")]), changed(&[(7, "right\n")]), vec![false]),
            ("next-line", changed(&[(5, "left\n")]), changed(&[(6, "right\n")]), vec![true]),
            ("insert-same-point", changed(&[(5, "line 5\nleft\n")]), changed(&[(5, "line 5\nright\n")]), vec![true]),
            ("insert-apart", changed(&[(5, "line 5\nleft\n")]), changed(&[(6, "line 6\nright\n")]), vec![false]),
            ("insert-by-an-edit", changed(&[(5, "line 5\nleft\n")]), changed(&[(6, "right\n")]), vec![true]),
            ("insert-at-the-top", format!("left\n{base}"), format!("right\n{base}"), vec![true]),
            ("append", format!("{base}left\n"), format!("{base}right\n"), vec![true]),
            ("delete-and-edit", changed(&[(5, ""), (6, "")]), changed(&[(6, "right\n")]), vec![true]),
            ("delete-apart", changed(&[(5, ""), (6, "")]), changed(&[(12, "")]), vec![false]),
            ("same-edit-and-more", changed(&[(5, "both\n")]), changed(&[(5, "both\n"), (15, "right\n")]), vec![false]),
            ("same-edit-then-other", changed(&[(5, "both\n"), (9, "left\n")]), changed(&[(5, "both\n"), (9, "right\n")]), vec![true]),
            ("line-ending", changed(&[(5, "both\r\n")]), changed(&[(5, "both\n")]), vec![true]),
            ("no-final-newline", format!("{base}both"), format!("{base}both\n"), vec![true]),
            ("identical", changed(&[(5, "both\n")]), changed(&[(5, "both\n")]), vec![]),
            ("one-side", changed(&[(5, "left\n")]), base.clone(), vec![]),
        ] {
            assert_eq!(overlaps(tag, &left, &right), expected, "{tag}");
        }
    }

    #[test]
    fn bytes_that_are_not_utf8_are_compared_as_they_are() {
        let pair = Pair::new("latin1", &[("a.txt", "one\n")]);
        write(&pair.left, "a.txt", b"caf\xe9\n");
        write(&pair.right, "a.txt", b"caf\xe8\n");
        assert_eq!(pair.same_path(), [("a.txt".to_string(), true)]);
    }

    #[test]
    fn committed_staged_and_unstaged_changes_all_count_from_the_merge_base() {
        let pair = Pair::new("states", &[("a.txt", &lines_with(&[])), ("b.txt", &lines_with(&[])), ("base only.txt", "one\n")]);
        write(&pair.left, "a.txt", lines_with(&[(5, "left\n")]));
        write(&pair.left, "b.txt", lines_with(&[(5, "left\n")]));
        commit_all(&pair.left);
        // Lines above the shared part: only ranges in the base stay comparable.
        write(&pair.right, "a.txt", format!("new\nnew\nnew\n{}", lines_with(&[(5, "right\n")])));
        run_git(&pair.right, &["add", "-A"]);
        write(&pair.right, "b.txt", format!("new\nnew\nnew\n{}", lines_with(&[(12, "right\n")])));
        assert_eq!(pair.same_path(), [("a.txt".to_string(), true), ("b.txt".to_string(), false)]);

        let shared = read_both(&pair.left, &pair.right).unwrap().unwrap();
        let fork_point = git2::Repository::open(&pair.right).unwrap().head().unwrap().target().unwrap().to_string();
        assert_eq!(shared.base, CommitId::parse(&fork_point).unwrap());
        assert_eq!(shared.right_branch.as_deref(), Some("feat/other"));
        run_git(&pair.right, &["checkout", "-q", "--detach"]);
        assert_eq!(read_both(&pair.left, &pair.right).unwrap().unwrap().right_branch, None);
    }

    #[test]
    fn a_change_that_the_worktree_undoes_is_not_shared() {
        let pair = Pair::new("undone", &[("a.txt", "one\n")]);
        write(&pair.left, "a.txt", "left\n");
        commit_all(&pair.left);
        write(&pair.left, "a.txt", "one\n");
        write(&pair.right, "a.txt", "right\n");
        assert_eq!(pair.same_path(), []);
    }

    #[test]
    fn a_file_with_an_unresolved_conflict_overlaps_with_any_change() {
        #[cfg(unix)]
        let odd_name = "line\n===ATELIER_SIDE===\n\"q\".txt";
        #[cfg(not(unix))]
        let odd_name = "odd name.txt";
        let names = ["a.txt", "deleted.txt", odd_name, "old name.txt", "resolved.txt", "undone.txt"];
        // A last line of its own, so that no file looks like another one renamed.
        let content = |name: &str, line: usize, text: &str| lines_with(&[(line, text)]) + &format!("{name:?}\n").repeat(20);
        let bases = names.map(|name| content(name, 5, "line 5\n"));
        let files: Vec<_> = names.into_iter().zip(bases.iter().map(String::as_str)).collect();
        let pair = Pair::new("conflict", &files);

        run_git(&pair.left, &["checkout", "-q", "-b", "incoming"]);
        for name in names {
            write(&pair.left, name, content(name, 5, "incoming\n"));
        }
        write(&pair.left, "added.txt", "incoming\n");
        commit_all(&pair.left);
        run_git(&pair.left, &["checkout", "-q", "-"]);
        for name in names {
            write(&pair.left, name, content(name, 5, "left\n"));
        }
        write(&pair.left, "added.txt", "left\n");
        run_git(&pair.left, &["rm", "-q", "-f", "deleted.txt"]);
        run_git(&pair.left, &["mv", "old name.txt", "new name.txt"]);
        commit_all(&pair.left);
        let merge = std::process::Command::new("git").arg("-C").arg(&pair.left).args(["merge", "-q", "incoming"]).output().unwrap();
        assert_eq!(merge.status.code(), Some(1), "{merge:?}");
        write(&pair.left, "undone.txt", content("undone.txt", 5, "line 5\n"));
        write(&pair.left, "resolved.txt", content("resolved.txt", 5, "left\n"));
        run_git(&pair.left, &["add", "resolved.txt"]);

        for name in names {
            write(&pair.right, name, content(name, 15, "right\n"));
        }
        write(&pair.right, "added.txt", "right\n");
        let shared = pair.shared();
        let overlaps: Vec<_> = shared.iter().map(|(left, right, overlaps)| (left.as_str(), right.as_str(), *overlaps)).collect();
        assert_eq!(
            overlaps,
            [
                ("a.txt", "a.txt", true),
                ("added.txt", "added.txt", true),
                ("deleted.txt", "deleted.txt", true),
                (odd_name, odd_name, true),
                ("old name.txt", "old name.txt", true),
                ("resolved.txt", "resolved.txt", false),
                ("undone.txt", "undone.txt", true),
            ]
        );
    }

    #[test]
    fn a_file_taken_out_of_the_index_but_kept_on_disk_overlaps_with_any_change() {
        let text = lines_with(&[]);
        let names = ["committed.txt", "edited.txt", "gone.txt", "ignored.txt", "kept.txt", "same.txt"];
        let pair = Pair::new("kept", &names.map(|name| (name, text.as_str())));
        run_git(&pair.left, &["rm", "-q", "--cached", "committed.txt"]);
        run_git(&pair.left, &["commit", "-q", "-m", "change"]);
        run_git(&pair.left, &["rm", "-q", "--cached", "edited.txt", "gone.txt", "ignored.txt", "kept.txt", "same.txt"]);
        write(&pair.left, ".gitignore", "ignored.txt\n");
        write(&pair.left, "edited.txt", lines_with(&[(5, "left\n")]));
        for name in names {
            write(&pair.right, name, lines_with(&[(15, "right\n")]));
        }
        // It is a deletion, so the content on disk does not count.
        write(&pair.left, "same.txt", lines_with(&[(15, "right\n")]));
        std::fs::remove_file(pair.right.join("gone.txt")).unwrap();
        let expected = ["committed.txt", "edited.txt", "ignored.txt", "kept.txt", "same.txt"].map(|name| (name.to_string(), true));
        assert_eq!(pair.same_path(), expected);
    }

    #[test]
    fn a_file_renamed_in_the_index_but_kept_on_disk_is_only_renamed() {
        let pair = Pair::new("renamed-kept", &[("config.txt", &lines_with(&[]))]);
        write(&pair.left, "example.txt", lines_with(&[]));
        run_git(&pair.left, &["rm", "-q", "--cached", "config.txt"]);
        run_git(&pair.left, &["add", "example.txt"]);
        write(&pair.right, "config.txt", lines_with(&[(5, "right\n")]));
        assert_eq!(pair.shared(), [("example.txt".to_string(), "config.txt".to_string(), false)]);
    }

    #[test]
    fn a_broken_submodule_does_not_stop_the_check() {
        let pair = Pair::new("submodule", &[("a.txt", &lines_with(&[]))]);
        let sub = pair.left.join("sub");
        std::fs::create_dir(&sub).unwrap();
        run_git(&sub, &["init", "-q"]);
        run_git(&sub, &["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "c"]);
        run_git(&pair.left, &["add", "sub"]);
        run_git(&pair.left, &["commit", "-q", "-m", "change"]);
        std::fs::rename(sub.join(".git"), sub.join("moved")).unwrap();
        write(&sub, ".git", "gitdir: /missing\n");
        for side in [&pair.left, &pair.right] {
            write(side, "a.txt", lines_with(&[(5, &format!("{}\n", side.display()))]));
        }
        assert_eq!(pair.same_path(), [("a.txt".to_string(), true)]);
    }

    #[test]
    fn a_file_added_on_both_sides_overlaps_unless_it_is_identical() {
        let pair = Pair::new("added", &[]);
        for (side, name) in [(&pair.left, "left"), (&pair.right, "right")] {
            write(side, "different.txt", format!("{name}\n"));
            write(side, "same.txt", "same\n");
            write(side, "committed on one side.txt", "same\n");
            write(side, "empty.txt", "");
            write(side, &format!("only {name}.txt"), "one\n");
        }
        run_git(&pair.left, &["add", "committed on one side.txt"]);
        run_git(&pair.left, &["commit", "-q", "-m", "change"]);
        assert_eq!(pair.same_path(), [("different.txt".to_string(), true)]);
    }

    #[test]
    fn a_deleted_file_overlaps_with_any_change_but_a_deletion() {
        let pair = Pair::new("deleted", &[("both.txt", "one\n"), ("edited.txt", "one\n"), ("left.txt", "one\n")]);
        for path in ["both.txt", "edited.txt", "left.txt"] {
            std::fs::remove_file(pair.left.join(path)).unwrap();
        }
        std::fs::remove_file(pair.right.join("both.txt")).unwrap();
        write(&pair.right, "edited.txt", "two\n");
        assert_eq!(pair.same_path(), [("edited.txt".to_string(), true)]);
    }

    #[test]
    fn a_renamed_file_is_compared_with_the_file_it_was() {
        let text = lines_with(&[]);
        let pair = Pair::new("renamed", &[("apart.txt", &text), ("same.txt", &format!("{text}same\n")), ("twice.txt", &format!("{text}twice\n"))]);
        for (from, to) in [("apart.txt", "moved/apart.txt"), ("same.txt", "same 2.txt"), ("twice.txt", "twice left.txt")] {
            std::fs::create_dir_all(pair.left.join("moved")).unwrap();
            run_git(&pair.left, &["mv", from, to]);
        }
        run_git(&pair.right, &["mv", "same.txt", "same 2.txt"]);
        run_git(&pair.right, &["mv", "twice.txt", "twice right.txt"]);
        write(&pair.right, "apart.txt", lines_with(&[(5, "right\n")]));
        let expect = |overlaps: bool| {
            [
                ("moved/apart.txt".to_string(), "apart.txt".to_string(), overlaps),
                ("twice left.txt".to_string(), "twice right.txt".to_string(), true),
            ]
        };
        assert_eq!(pair.shared(), expect(false));
        write(&pair.left, "moved/apart.txt", lines_with(&[(5, "left\n")]));
        assert_eq!(pair.shared(), expect(true));
    }

    #[test]
    fn a_new_file_overlaps_with_a_file_renamed_to_its_name() {
        let pair = Pair::new("collision", &[("old.txt", &lines_with(&[]))]);
        write(&pair.left, "new.txt", "left\n");
        run_git(&pair.right, &["mv", "old.txt", "new.txt"]);
        assert_eq!(pair.same_path(), [("new.txt".to_string(), true)]);
    }

    #[test]
    fn binary_files_overlap_unless_they_are_identical() {
        let pair = Pair::new("binary", &[("a.bin", "\0one"), ("same.bin", "\0one")]);
        for (side, content) in [(&pair.left, "\0left"), (&pair.right, "\0right")] {
            write(side, "a.bin", content);
            write(side, "same.bin", "\0two");
        }
        assert_eq!(pair.same_path(), [("a.bin".to_string(), true)]);
    }

    #[test]
    fn names_that_git_quotes_are_read_as_they_are() {
        #[allow(unused_mut)]
        let mut names = vec!["dir with space/été 日本.txt", "it's [id].txt"];
        #[cfg(unix)]
        names.extend(["back\\slash \"q\".txt", "line\nbreak\t.txt", "-dash.txt", ":(top)x.txt", "cr\r"]);
        names.sort();
        let files: Vec<(&str, &str)> = names.iter().map(|name| (*name, "one\n")).collect();
        let pair = Pair::new("names", &files);
        for name in &names {
            write(&pair.left, name, "left\n");
            write(&pair.right, name, "right\n");
        }
        let expected: Vec<_> = names.iter().map(|name| (name.to_string(), true)).collect();
        assert_eq!(pair.same_path(), expected);
    }

    #[cfg(unix)]
    #[test]
    fn untracked_names_and_links_are_read_the_same_remotely() {
        let pair = Pair::new("untracked-names", &[]);
        for (side, name) in [(&pair.left, "left"), (&pair.right, "right")] {
            for path in ["line\nbreak.txt", "*.txt", "-dash.txt", "été.txt", "\"quoted\".txt"] {
                write(side, path, format!("{name}\n"));
            }
            for path in ["\"same", "same\r"] {
                write(side, path, "same\n");
            }
            std::os::unix::fs::symlink("/nowhere", side.join("same link")).unwrap();
            std::os::unix::fs::symlink(name, side.join("other link")).unwrap();
            // Another repository, which git lists as one name.
            run_git(side, &["init", "-q", "nested"]);
            write(side, "nested/a.txt", name);
        }
        let mut expected = ["line\nbreak.txt", "*.txt", "-dash.txt", "été.txt", "\"quoted\".txt", "other link"].map(|path| (path.to_string(), true));
        expected.sort();
        assert_eq!(pair.same_path(), expected);
    }

    #[cfg(unix)]
    #[test]
    fn a_change_of_mode_alone_never_overlaps_with_an_edit() {
        use std::os::unix::fs::PermissionsExt;
        let pair = Pair::new("mode", &[("a.sh", "one\n"), ("both.sh", "one\n"), ("link", "one\n")]);
        let make_executable = |file: PathBuf| std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o755)).unwrap();
        make_executable(pair.left.join("a.sh"));
        make_executable(pair.left.join("both.sh"));
        make_executable(pair.right.join("both.sh"));
        write(&pair.right, "a.sh", "two\n");
        std::fs::remove_file(pair.left.join("link")).unwrap();
        std::os::unix::fs::symlink("target", pair.left.join("link")).unwrap();
        write(&pair.right, "link", "two\n");
        assert_eq!(pair.same_path(), [("a.sh".to_string(), false), ("link".to_string(), true)]);
    }

    #[test]
    fn lock_files_and_ignored_files_are_left_out() {
        let pair = Pair::new("lock", &[(".gitignore", "*.log\n"), ("web/pnpm-lock.yaml", "base")]);
        for (side, name) in [(&pair.left, "left"), (&pair.right, "right")] {
            for path in ["Cargo.lock", "web/pnpm-lock.yaml", "web/my-Cargo.lock.txt", "debug.log"] {
                write(side, path, name);
            }
        }
        assert_eq!(pair.same_path(), [("web/my-Cargo.lock.txt".to_string(), true)]);
        assert!(["package-lock.json", "a/yarn.lock", "go.sum"].iter().all(|path| is_lock_file(path)));
        assert!(!is_lock_file("src/lock.rs"));
    }

    #[test]
    fn a_subfolder_stands_for_its_whole_worktree() {
        let pair = Pair::new("subfolder", &[("web/a.txt", "one\n"), ("api/b.txt", "one\n")]);
        for (side, name) in [(&pair.left, "left"), (&pair.right, "right")] {
            write(side, "web/a.txt", name);
            write(side, "api/b.txt", name);
        }
        let shared = read_both(&pair.left.join("web"), &pair.right.join("api")).unwrap().unwrap();
        assert_eq!(shared.files.iter().map(|f| f.left_path.as_str()).collect::<Vec<_>>(), ["api/b.txt", "web/a.txt"]);
        assert_eq!(read_both(&pair.left, &pair.left.join("web")).unwrap(), None);
    }

    #[test]
    fn folders_without_a_common_history_are_not_comparable() {
        let pair = Pair::new("not-comparable", &[]);
        let other_repo = diff_test_repo("not-comparable-other");
        let no_repo = unique_test_dir("not-comparable-none");
        for other in [&pair.left, &other_repo, &no_repo, &no_repo.join("missing"), &pair.left.join(".git")] {
            assert_eq!(read_both(&pair.left, other).unwrap(), None, "{other:?}");
            assert_eq!(read_both(other, &pair.left).unwrap(), None, "{other:?}");
        }
        assert!(read_both(&pair.left, &pair.right).unwrap().is_some());

        run_git(&pair.right, &["checkout", "-q", "--orphan", "unborn"]);
        assert_eq!(read_both(&pair.left, &pair.right).unwrap(), None);
        run_git(&pair.right, &["commit", "-q", "-m", "unrelated"]);
        assert_eq!(read_both(&pair.left, &pair.right).unwrap(), None);

        std::fs::remove_dir_all(&other_repo).ok();
        std::fs::remove_dir_all(&no_repo).ok();
    }

    #[test]
    fn a_git_failure_is_an_error_and_not_an_empty_result() {
        let broken = broken_repo("shared-broken");
        let good = diff_test_repo("shared-good");
        assert!(read_both(&broken, &good).is_err());
        assert!(read_both(&good, &broken).is_err());

        let pair = Pair::new("missing-object", &[("a.txt", "one\n")]);
        write(&pair.left, "a.txt", "left\n");
        write(&pair.right, "a.txt", "right\n");
        let repo = git2::Repository::open(&pair.left).unwrap();
        let tree = repo.head().unwrap().peel_to_tree().unwrap().id().to_string();
        crate::commands::git_test_support::remove_object(&pair.left, &tree);
        assert!(read_both(&pair.left, &pair.right).is_err());

        let pair = Pair::new("missing-commit", &[("a.txt", "one\n")]);
        write(&pair.left, "a.txt", "two\n");
        commit_all(&pair.left);
        let between = git2::Repository::open(&pair.left).unwrap().head().unwrap().target().unwrap().to_string();
        write(&pair.left, "a.txt", "three\n");
        commit_all(&pair.left);
        crate::commands::git_test_support::remove_object(&pair.left, &between);
        assert!(read_both(&pair.left, &pair.right).is_err());

        std::fs::remove_dir_all(&broken).ok();
        std::fs::remove_dir_all(&good).ok();
    }

    #[test]
    fn a_remote_answer_that_was_cut_short_is_an_error() {
        let whole = format!("{}\n\n{SIDE_MARKER}\nmain\n\n{SIDE_MARKER}\nother\n\n{UNMERGED_MARKER}\n\n{UNTRACKED_MARKER}\na.txt\0f\0\0{}\n", "2".repeat(40), "1".repeat(40));
        assert!(parse_remote_shared_changes(whole.as_bytes()).unwrap().is_some());
        for end in ["", "not compar", &whole[..whole.len() / 4], &whole[..whole.len() - 42], &whole[..whole.len() - 45], &whole[1..]] {
            assert!(parse_remote_shared_changes(end.as_bytes()).is_err(), "{end:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn folder_names_never_run_as_options_or_commands() {
        let pair = Pair::new("quoting", &[("a.txt", "one\n")]);
        let parent = unique_test_dir("quoting-folders");
        let canary = parent.join("canary");
        let hostile = parent.join(format!("it's $(touch {0}) `touch {0}` \"; touch {0}; #", canary.to_str().unwrap().replace('/', "_")));
        run_git(&pair.left, &["worktree", "add", "-q", "--detach", hostile.to_str().unwrap()]);
        write(&pair.left, "a.txt", "left\n");
        write(&hostile, "a.txt", "hostile\n");
        assert_eq!(read_both(&pair.left, &hostile).unwrap().unwrap().files.len(), 1);
        assert_eq!(read_both(&hostile, &pair.left).unwrap().unwrap().files.len(), 1);
        assert_eq!(std::fs::read_dir(&parent).unwrap().count(), 1);
        for folder in ["--upload-pack=touch", "-", "--git-dir=/tmp"] {
            assert_eq!(read_as_remote(pair.left.to_str().unwrap(), folder).unwrap(), None, "{folder}");
        }
        std::fs::remove_dir_all(&parent).ok();
    }
}
