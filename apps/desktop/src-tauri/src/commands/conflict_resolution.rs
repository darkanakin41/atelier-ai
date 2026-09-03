// Shared pick-a-side conflict resolution: list conflicting files/hunks and
// apply a per-hunk ours/theirs choice. Deliberately caller-agnostic — it
// knows nothing about *which* git operation produced the conflict (merge,
// pull, rebase, cherry-pick), so #437 (rebase) and #438 (cherry-pick) can
// reuse it unchanged once they land, alongside the pull/merge caller wired
// up in #440 itself.
//
// Scope is pick-a-side per hunk, not a 3-way merge editor (#440's own
// non-goal). Two shapes of conflict fall outside what pick-a-side can even
// represent, and are reported as `resolvable: false` rather than forced:
// - a delete/modify conflict (the file is missing on one side entirely —
//   there is no "their" or "our" *content* to choose between, and git never
//   writes conflict markers into the working tree for this case);
// - a binary conflict (git doesn't write text conflict markers either).
// Both point the user at a terminal instead of attempting anything.
use crate::commands::ssh::{check_ssh_output, remote_path_arg, ssh_exec};
use crate::AppError;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::process::Stdio;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum ConflictSide {
    Ours,
    Theirs,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConflictHunk {
    pub id: String,
    pub ours: String,
    pub theirs: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    pub path: String,
    pub resolvable: bool,
    pub reason: Option<String>,
    pub hunks: Vec<ConflictHunk>,
}

const DELETE_MODIFY_REASON: &str =
    "This file was deleted on one side and modified on the other — there's no ours/theirs content to pick a side from. Resolve it from a terminal.";
const BINARY_REASON: &str = "This is a binary file conflict — pick-a-side can't represent it. Resolve it from a terminal.";
const NO_MARKERS_REASON: &str =
    "No conflict markers were found in this file's content — it can't be represented as ours/theirs hunks. Resolve it from a terminal.";
const READ_ERROR_REASON: &str = "This file couldn't be read. Resolve it from a terminal.";

const OURS_MARKER: &str = "<<<<<<<";
const BASE_MARKER: &str = "|||||||";
const SEP_MARKER: &str = "=======";
const THEIRS_MARKER: &str = ">>>>>>>";

/// Parse standard (optionally diff3-style) git conflict markers out of file
/// content into a list of hunks. A hunk's `id` is the 0-based line index of
/// its `<<<<<<<` marker in the content it was parsed from — stable within one
/// read, but callers must re-fetch hunks after every applied change rather
/// than reuse stale ids.
fn parse_conflict_hunks(content: &str) -> Vec<ConflictHunk> {
    let lines: Vec<&str> = content.lines().collect();
    let mut hunks = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        if !lines[i].starts_with(OURS_MARKER) {
            i += 1;
            continue;
        }
        let start = i;
        let mut j = i + 1;
        let mut ours = Vec::new();
        while j < lines.len() && !lines[j].starts_with(BASE_MARKER) && !lines[j].starts_with(SEP_MARKER) {
            ours.push(lines[j]);
            j += 1;
        }
        if j < lines.len() && lines[j].starts_with(BASE_MARKER) {
            j += 1;
            while j < lines.len() && !lines[j].starts_with(SEP_MARKER) {
                j += 1;
            }
        }
        if j >= lines.len() || !lines[j].starts_with(SEP_MARKER) {
            // Malformed marker set (missing `=======`) — stop scanning
            // rather than mis-parse the remainder of the file.
            break;
        }
        j += 1;
        let mut theirs = Vec::new();
        while j < lines.len() && !lines[j].starts_with(THEIRS_MARKER) {
            theirs.push(lines[j]);
            j += 1;
        }
        if j >= lines.len() {
            break;
        }
        hunks.push(ConflictHunk { id: start.to_string(), ours: ours.join("\n"), theirs: theirs.join("\n") });
        i = j + 1;
    }
    hunks
}

/// Replace the conflict hunk whose `<<<<<<<` line is at line index `hunk_id`
/// (parsed as a `usize`) with the chosen side's content. Returns the updated
/// file content, or `None` if `hunk_id` doesn't name a well-formed hunk in
/// `content` (already resolved, stale id, or malformed markers).
fn apply_conflict_hunk(content: &str, hunk_id: &str, side: ConflictSide) -> Option<String> {
    let start: usize = hunk_id.parse().ok()?;
    let lines: Vec<&str> = content.lines().collect();
    if start >= lines.len() || !lines[start].starts_with(OURS_MARKER) {
        return None;
    }

    let mut i = start + 1;
    let mut ours = Vec::new();
    while i < lines.len() && !lines[i].starts_with(BASE_MARKER) && !lines[i].starts_with(SEP_MARKER) {
        ours.push(lines[i]);
        i += 1;
    }
    if i < lines.len() && lines[i].starts_with(BASE_MARKER) {
        i += 1;
        while i < lines.len() && !lines[i].starts_with(SEP_MARKER) {
            i += 1;
        }
    }
    if i >= lines.len() || !lines[i].starts_with(SEP_MARKER) {
        return None;
    }
    i += 1;
    let mut theirs = Vec::new();
    while i < lines.len() && !lines[i].starts_with(THEIRS_MARKER) {
        theirs.push(lines[i]);
        i += 1;
    }
    if i >= lines.len() {
        return None;
    }
    let end = i; // index of the `>>>>>>>` line

    let chosen = match side {
        ConflictSide::Ours => ours,
        ConflictSide::Theirs => theirs,
    };

    let mut result: Vec<&str> = Vec::with_capacity(lines.len());
    result.extend_from_slice(&lines[..start]);
    result.extend_from_slice(&chosen);
    result.extend_from_slice(&lines[end + 1..]);
    let mut joined = result.join("\n");
    if content.ends_with('\n') {
        joined.push('\n');
    }
    // `.lines()` above strips the `\r` of a `\r\n` terminator along with the
    // `\n` itself — restore it so resolving one hunk in a CRLF file doesn't
    // rewrite every other line's ending too.
    if content.contains("\r\n") {
        joined = joined.replace('\n', "\r\n");
    }
    Some(joined)
}

// ---------------------------------------------------------------------------
// Local (git2)
// ---------------------------------------------------------------------------

fn local_conflict_paths(repo: &git2::Repository) -> Result<Vec<(String, bool, Option<String>)>, AppError> {
    let index = repo.index()?;
    let mut out = Vec::new();
    for conflict in index.conflicts()? {
        let conflict = conflict?;
        let Some(path) = conflict
            .our
            .as_ref()
            .or(conflict.their.as_ref())
            .or(conflict.ancestor.as_ref())
            .map(|e| String::from_utf8_lossy(&e.path).into_owned())
        else {
            continue;
        };
        if conflict.our.is_none() || conflict.their.is_none() {
            out.push((path, false, Some(DELETE_MODIFY_REASON.to_string())));
        } else {
            out.push((path, true, None));
        }
    }
    Ok(out)
}

fn conflict_file_from_bytes(path: String, bytes: Vec<u8>) -> ConflictFile {
    let Ok(content) = String::from_utf8(bytes) else {
        return ConflictFile { path, resolvable: false, reason: Some(BINARY_REASON.to_string()), hunks: Vec::new() };
    };
    let hunks = parse_conflict_hunks(&content);
    if hunks.is_empty() {
        ConflictFile { path, resolvable: false, reason: Some(NO_MARKERS_REASON.to_string()), hunks: Vec::new() }
    } else {
        ConflictFile { path, resolvable: true, reason: None, hunks }
    }
}

fn list_git_conflicts_blocking(folder: &str) -> Result<Vec<ConflictFile>, AppError> {
    let repo = git2::Repository::discover(folder)?;
    let workdir = repo.workdir().map(Path::to_path_buf).unwrap_or_else(|| Path::new(folder).to_path_buf());
    let mut files = Vec::new();
    for (path, resolvable, reason) in local_conflict_paths(&repo)? {
        if !resolvable {
            files.push(ConflictFile { path, resolvable, reason, hunks: Vec::new() });
            continue;
        }
        let Ok(bytes) = std::fs::read(workdir.join(&path)) else {
            files.push(ConflictFile { path, resolvable: false, reason: Some(READ_ERROR_REASON.to_string()), hunks: Vec::new() });
            continue;
        };
        files.push(conflict_file_from_bytes(path, bytes));
    }
    Ok(files)
}

#[tauri::command]
pub async fn list_git_conflicts(folder: String) -> Result<Vec<ConflictFile>, AppError> {
    tauri::async_runtime::spawn_blocking(move || list_git_conflicts_blocking(&folder)).await.map_err(AppError::io)?
}

/// Applies `side` to the hunk `hunk_id` in `path` (repo-relative). Once the
/// file has no conflict markers left, it's staged (`git add` equivalent) and
/// `Ok(true)` is returned; otherwise `Ok(false)` — more hunks remain.
fn resolve_git_conflict_hunk_blocking(folder: &str, path: &str, hunk_id: &str, side: ConflictSide) -> Result<bool, AppError> {
    let repo = git2::Repository::discover(folder)?;
    let workdir = repo.workdir().map(Path::to_path_buf).unwrap_or_else(|| Path::new(folder).to_path_buf());
    let full_path = workdir.join(path);
    let content = std::fs::read_to_string(&full_path)?;
    let updated = apply_conflict_hunk(&content, hunk_id, side)
        .ok_or_else(|| AppError::parse(format!("Conflict hunk {hunk_id} not found in {path}")))?;
    std::fs::write(&full_path, &updated)?;

    let resolved = parse_conflict_hunks(&updated).is_empty();
    if resolved {
        let mut index = repo.index()?;
        index.add_path(Path::new(path))?;
        index.write()?;
    }
    Ok(resolved)
}

#[tauri::command]
pub async fn resolve_git_conflict_hunk(folder: String, path: String, hunk_id: String, side: ConflictSide) -> Result<bool, AppError> {
    tauri::async_runtime::spawn_blocking(move || resolve_git_conflict_hunk_blocking(&folder, &path, &hunk_id, side))
        .await
        .map_err(AppError::io)?
}

// ---------------------------------------------------------------------------
// Remote (SSH text channel — `git ls-files -u` + conflict-marker parsing)
// ---------------------------------------------------------------------------

/// Structurally parses `git ls-files -u` output (`<mode> <object> <stage>\t<path>`,
/// one line per stage present for an unmerged path — stage 1 = ancestor,
/// 2 = ours, 3 = theirs) into an ordered list of `(path, stages seen)`.
fn parse_ls_files_unmerged(text: &str) -> Vec<(String, BTreeSet<u8>)> {
    let mut order: Vec<String> = Vec::new();
    let mut stages_by_path: HashMap<String, BTreeSet<u8>> = HashMap::new();
    for line in text.lines() {
        let Some((meta, path)) = line.split_once('\t') else { continue };
        let mut parts = meta.split_whitespace();
        let (Some(_mode), Some(_object), Some(stage_str)) = (parts.next(), parts.next(), parts.next()) else { continue };
        let Ok(stage) = stage_str.parse::<u8>() else { continue };
        if !stages_by_path.contains_key(path) {
            order.push(path.to_string());
        }
        stages_by_path.entry(path.to_string()).or_default().insert(stage);
    }
    order.into_iter().filter_map(|p| stages_by_path.remove(&p).map(|s| (p, s))).collect()
}

/// A conflict is pick-a-side resolvable only when both "ours" (stage 2) and
/// "theirs" (stage 3) are present — a missing stage means a delete/modify
/// conflict, which has no ours/theirs *content* to choose between.
fn conflict_resolvability_from_stages(stages: &BTreeSet<u8>) -> (bool, Option<String>) {
    if stages.contains(&2) && stages.contains(&3) {
        (true, None)
    } else {
        (false, Some(DELETE_MODIFY_REASON.to_string()))
    }
}

fn remote_conflict_paths(host: &str, folder: &str) -> Result<Vec<(String, bool, Option<String>)>, AppError> {
    let cmd = format!("git -C {} ls-files -u", remote_path_arg(folder));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    let text = String::from_utf8_lossy(&output.stdout);
    Ok(parse_ls_files_unmerged(&text)
        .into_iter()
        .map(|(path, stages)| {
            let (resolvable, reason) = conflict_resolvability_from_stages(&stages);
            (path, resolvable, reason)
        })
        .collect())
}

fn remote_full_path(folder: &str, path: &str) -> String {
    format!("{}/{}", folder.trim_end_matches('/'), path)
}

fn read_remote_conflict_file(host: &str, folder: &str, path: &str) -> Result<Vec<u8>, AppError> {
    let cmd = format!("cat {}", remote_path_arg(&remote_full_path(folder, path)));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(output.stdout)
}

fn write_remote_conflict_file(host: &str, folder: &str, path: &str, content: &str) -> Result<(), AppError> {
    let cmd = format!("cat > {}", remote_path_arg(&remote_full_path(folder, path)));
    let mut child =
        ssh_exec(host, &cmd).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(AppError::io)?;
    use std::io::Write;
    child.stdin.take().unwrap().write_all(content.as_bytes()).map_err(AppError::io)?;
    let out = child.wait_with_output().map_err(AppError::io)?;
    check_ssh_output(&out).map_err(AppError::ssh)?;
    Ok(())
}

fn stage_remote_conflict_file(host: &str, folder: &str, path: &str) -> Result<(), AppError> {
    let cmd = format!("git -C {} add -- {}", remote_path_arg(folder), remote_path_arg(path));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(())
}

fn list_remote_git_conflicts_inner(host: &str, folder: &str) -> Result<Vec<ConflictFile>, AppError> {
    let mut files = Vec::new();
    for (path, resolvable, reason) in remote_conflict_paths(host, folder)? {
        if !resolvable {
            files.push(ConflictFile { path, resolvable, reason, hunks: Vec::new() });
            continue;
        }
        let bytes = read_remote_conflict_file(host, folder, &path)?;
        files.push(conflict_file_from_bytes(path, bytes));
    }
    Ok(files)
}

#[tauri::command]
pub async fn list_remote_git_conflicts(host: String, folder: String) -> Result<Vec<ConflictFile>, AppError> {
    tauri::async_runtime::spawn_blocking(move || list_remote_git_conflicts_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn resolve_remote_git_conflict_hunk_inner(
    host: &str,
    folder: &str,
    path: &str,
    hunk_id: &str,
    side: ConflictSide,
) -> Result<bool, AppError> {
    let bytes = read_remote_conflict_file(host, folder, path)?;
    let content = String::from_utf8(bytes).map_err(|_| AppError::parse("not a valid UTF-8 text file"))?;
    let updated = apply_conflict_hunk(&content, hunk_id, side)
        .ok_or_else(|| AppError::parse(format!("Conflict hunk {hunk_id} not found in {path}")))?;
    write_remote_conflict_file(host, folder, path, &updated)?;

    let resolved = parse_conflict_hunks(&updated).is_empty();
    if resolved {
        stage_remote_conflict_file(host, folder, path)?;
    }
    Ok(resolved)
}

#[tauri::command]
pub async fn resolve_remote_git_conflict_hunk(
    host: String,
    folder: String,
    path: String,
    hunk_id: String,
    side: ConflictSide,
) -> Result<bool, AppError> {
    tauri::async_runtime::spawn_blocking(move || resolve_remote_git_conflict_hunk_inner(&host, &folder, &path, &hunk_id, side))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_single_hunk() {
        let content = "before\n<<<<<<< HEAD\nours line\n=======\ntheirs line\n>>>>>>> branch\nafter\n";
        let hunks = parse_conflict_hunks(content);
        assert_eq!(hunks.len(), 1);
        assert_eq!(hunks[0].ours, "ours line");
        assert_eq!(hunks[0].theirs, "theirs line");
    }

    #[test]
    fn skips_the_diff3_ancestor_block() {
        let content = "<<<<<<< HEAD\nours\n||||||| base\nancestor\n=======\ntheirs\n>>>>>>> branch\n";
        let hunks = parse_conflict_hunks(content);
        assert_eq!(hunks.len(), 1);
        assert_eq!(hunks[0].ours, "ours");
        assert_eq!(hunks[0].theirs, "theirs");
    }

    #[test]
    fn parses_multiple_hunks_in_one_file() {
        let content = "<<<<<<< HEAD\na1\n=======\nb1\n>>>>>>> branch\nmid\n<<<<<<< HEAD\na2\n=======\nb2\n>>>>>>> branch\n";
        let hunks = parse_conflict_hunks(content);
        assert_eq!(hunks.len(), 2);
        assert_eq!(hunks[0].ours, "a1");
        assert_eq!(hunks[1].ours, "a2");
    }

    #[test]
    fn returns_no_hunks_for_content_without_markers() {
        assert!(parse_conflict_hunks("plain content\nno markers here\n").is_empty());
    }

    #[test]
    fn stops_at_a_malformed_marker_set() {
        let content = "<<<<<<< HEAD\nours with no separator\n";
        assert!(parse_conflict_hunks(content).is_empty());
    }

    #[test]
    fn multi_line_ours_and_theirs_blocks_join_with_newlines() {
        let content = "<<<<<<< HEAD\nours 1\nours 2\n=======\ntheirs 1\ntheirs 2\ntheirs 3\n>>>>>>> branch\n";
        let hunks = parse_conflict_hunks(content);
        assert_eq!(hunks[0].ours, "ours 1\nours 2");
        assert_eq!(hunks[0].theirs, "theirs 1\ntheirs 2\ntheirs 3");
    }

    #[test]
    fn apply_conflict_hunk_picks_ours() {
        let content = "before\n<<<<<<< HEAD\nour line\n=======\ntheir line\n>>>>>>> branch\nafter\n";
        let updated = apply_conflict_hunk(content, "1", ConflictSide::Ours).unwrap();
        assert_eq!(updated, "before\nour line\nafter\n");
    }

    #[test]
    fn apply_conflict_hunk_picks_theirs() {
        let content = "<<<<<<< HEAD\nour line\n=======\ntheir line\n>>>>>>> branch\n";
        let updated = apply_conflict_hunk(content, "0", ConflictSide::Theirs).unwrap();
        assert_eq!(updated, "their line\n");
    }

    #[test]
    fn apply_conflict_hunk_returns_none_for_a_stale_id() {
        let content = "<<<<<<< HEAD\nour line\n=======\ntheir line\n>>>>>>> branch\n";
        assert!(apply_conflict_hunk(content, "5", ConflictSide::Ours).is_none());
        assert!(apply_conflict_hunk(content, "not-a-number", ConflictSide::Ours).is_none());
    }

    #[test]
    fn apply_conflict_hunk_resolving_the_last_hunk_leaves_no_markers() {
        let content = "<<<<<<< HEAD\nour line\n=======\ntheir line\n>>>>>>> branch\n";
        let updated = apply_conflict_hunk(content, "0", ConflictSide::Ours).unwrap();
        assert!(parse_conflict_hunks(&updated).is_empty());
    }

    #[test]
    fn apply_conflict_hunk_resolving_one_of_two_hunks_leaves_the_other() {
        let content = "<<<<<<< HEAD\na1\n=======\nb1\n>>>>>>> branch\nmid\n<<<<<<< HEAD\na2\n=======\nb2\n>>>>>>> branch\n";
        let updated = apply_conflict_hunk(content, "0", ConflictSide::Ours).unwrap();
        let remaining = parse_conflict_hunks(&updated);
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].ours, "a2");
    }

    #[test]
    fn apply_conflict_hunk_preserves_crlf_line_endings() {
        let content = "before\r\n<<<<<<< HEAD\r\nour line\r\n=======\r\ntheir line\r\n>>>>>>> branch\r\nafter\r\n";
        let updated = apply_conflict_hunk(content, "1", ConflictSide::Ours).unwrap();
        assert_eq!(updated, "before\r\nour line\r\nafter\r\n");
    }

    #[test]
    fn apply_conflict_hunk_leaves_lf_only_content_unchanged_in_style() {
        let content = "before\n<<<<<<< HEAD\nour line\n=======\ntheir line\n>>>>>>> branch\nafter\n";
        let updated = apply_conflict_hunk(content, "1", ConflictSide::Ours).unwrap();
        assert!(!updated.contains('\r'));
    }

    #[test]
    fn conflict_resolvability_from_stages_requires_both_our_and_their_stage() {
        let (resolvable, reason) = conflict_resolvability_from_stages(&BTreeSet::from([1, 2, 3]));
        assert!(resolvable);
        assert!(reason.is_none());
    }

    #[test]
    fn conflict_resolvability_from_stages_flags_a_missing_our_stage() {
        let (resolvable, reason) = conflict_resolvability_from_stages(&BTreeSet::from([1, 3]));
        assert!(!resolvable);
        assert_eq!(reason.as_deref(), Some(DELETE_MODIFY_REASON));
    }

    #[test]
    fn conflict_resolvability_from_stages_flags_a_missing_their_stage() {
        let (resolvable, reason) = conflict_resolvability_from_stages(&BTreeSet::from([1, 2]));
        assert!(!resolvable);
        assert_eq!(reason.as_deref(), Some(DELETE_MODIFY_REASON));
    }

    #[test]
    fn conflict_file_from_bytes_flags_binary_content_unresolvable() {
        let file = conflict_file_from_bytes("image.png".to_string(), vec![0xff, 0xfe, 0x00, 0x01]);
        assert!(!file.resolvable);
        assert_eq!(file.reason.as_deref(), Some(BINARY_REASON));
        assert!(file.hunks.is_empty());
    }

    #[test]
    fn conflict_file_from_bytes_flags_missing_markers_unresolvable() {
        let file = conflict_file_from_bytes("clean.txt".to_string(), b"no markers here\n".to_vec());
        assert!(!file.resolvable);
        assert_eq!(file.reason.as_deref(), Some(NO_MARKERS_REASON));
    }

    #[test]
    fn conflict_file_from_bytes_parses_valid_conflict_text() {
        let file = conflict_file_from_bytes(
            "a.txt".to_string(),
            b"<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> branch\n".to_vec(),
        );
        assert!(file.resolvable);
        assert_eq!(file.hunks.len(), 1);
    }

    #[test]
    fn parse_ls_files_unmerged_groups_stages_by_path() {
        let text = "100644 aaa 1\tboth.txt\n100644 bbb 2\tboth.txt\n100644 ccc 3\tboth.txt\n100644 ddd 2\tadded-by-us.txt\n";
        let parsed = parse_ls_files_unmerged(text);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].0, "both.txt");
        assert_eq!(parsed[0].1, BTreeSet::from([1, 2, 3]));
        assert_eq!(parsed[1].0, "added-by-us.txt");
        assert_eq!(parsed[1].1, BTreeSet::from([2]));
    }

    #[test]
    fn parse_ls_files_unmerged_ignores_malformed_lines() {
        assert!(parse_ls_files_unmerged("not a valid line at all\n").is_empty());
        assert!(parse_ls_files_unmerged("").is_empty());
    }

    #[test]
    fn remote_full_path_joins_folder_and_relative_path() {
        assert_eq!(remote_full_path("/srv/app", "src/main.rs"), "/srv/app/src/main.rs");
        assert_eq!(remote_full_path("/srv/app/", "src/main.rs"), "/srv/app/src/main.rs");
    }

    fn test_repo_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atelier-conflict-test-{}-{}-{:?}",
            tag,
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn list_git_conflicts_reports_both_modified_hunks_for_a_real_merge_conflict() {
        let dir = test_repo_dir("list");
        let repo = git2::Repository::init(&dir).unwrap();
        let sig = git2::Signature::now("Test", "test@example.com").unwrap();

        std::fs::write(dir.join("file.txt"), "base\n").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("file.txt")).unwrap();
        let tree_id = index.write_tree().unwrap();
        index.write().unwrap();
        let base_commit =
            repo.commit(Some("HEAD"), &sig, &sig, "base", &repo.find_tree(tree_id).unwrap(), &[]).unwrap();

        repo.branch("theirs", &repo.find_commit(base_commit).unwrap(), false).unwrap();

        std::fs::write(dir.join("file.txt"), "ours change\n").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("file.txt")).unwrap();
        let ours_tree = index.write_tree().unwrap();
        index.write().unwrap();
        let ours_commit = repo
            .commit(Some("HEAD"), &sig, &sig, "ours", &repo.find_tree(ours_tree).unwrap(), &[&repo.find_commit(base_commit).unwrap()])
            .unwrap();

        repo.set_head("refs/heads/theirs").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        std::fs::write(dir.join("file.txt"), "theirs change\n").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("file.txt")).unwrap();
        let theirs_tree = index.write_tree().unwrap();
        index.write().unwrap();
        let theirs_commit = repo
            .commit(Some("HEAD"), &sig, &sig, "theirs", &repo.find_tree(theirs_tree).unwrap(), &[&repo.find_commit(base_commit).unwrap()])
            .unwrap();

        repo.set_head_detached(ours_commit).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();

        let mut merge_opts = git2::MergeOptions::new();
        let annotated = repo.find_annotated_commit(theirs_commit).unwrap();
        repo.merge(&[&annotated], Some(&mut merge_opts), None).unwrap();

        let files = list_git_conflicts_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(files.len(), 1);
        assert!(files[0].resolvable, "{:?}", files[0].reason);
        assert_eq!(files[0].hunks.len(), 1);
        assert_eq!(files[0].hunks[0].ours.trim(), "ours change");
        assert_eq!(files[0].hunks[0].theirs.trim(), "theirs change");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn list_git_conflicts_reports_a_delete_modify_conflict_as_unresolvable() {
        let dir = test_repo_dir("delete-modify");
        let repo = git2::Repository::init(&dir).unwrap();
        let sig = git2::Signature::now("Test", "test@example.com").unwrap();

        std::fs::write(dir.join("file.txt"), "base\n").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("file.txt")).unwrap();
        let tree_id = index.write_tree().unwrap();
        index.write().unwrap();
        let base_commit =
            repo.commit(Some("HEAD"), &sig, &sig, "base", &repo.find_tree(tree_id).unwrap(), &[]).unwrap();

        repo.branch("theirs", &repo.find_commit(base_commit).unwrap(), false).unwrap();

        // "ours" deletes the file.
        std::fs::remove_file(dir.join("file.txt")).unwrap();
        let mut index = repo.index().unwrap();
        index.remove_path(Path::new("file.txt")).unwrap();
        let ours_tree = index.write_tree().unwrap();
        index.write().unwrap();
        let ours_commit = repo
            .commit(Some("HEAD"), &sig, &sig, "ours deletes", &repo.find_tree(ours_tree).unwrap(), &[&repo.find_commit(base_commit).unwrap()])
            .unwrap();

        // "theirs" modifies the same file.
        repo.set_head("refs/heads/theirs").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        std::fs::write(dir.join("file.txt"), "theirs change\n").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("file.txt")).unwrap();
        let theirs_tree = index.write_tree().unwrap();
        index.write().unwrap();
        let theirs_commit = repo
            .commit(Some("HEAD"), &sig, &sig, "theirs modifies", &repo.find_tree(theirs_tree).unwrap(), &[&repo.find_commit(base_commit).unwrap()])
            .unwrap();

        repo.set_head_detached(ours_commit).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();

        let mut merge_opts = git2::MergeOptions::new();
        let annotated = repo.find_annotated_commit(theirs_commit).unwrap();
        repo.merge(&[&annotated], Some(&mut merge_opts), None).unwrap();

        let files = list_git_conflicts_blocking(dir.to_str().unwrap()).unwrap();
        assert_eq!(files.len(), 1);
        assert!(!files[0].resolvable);
        assert_eq!(files[0].reason.as_deref(), Some(DELETE_MODIFY_REASON));
        assert!(files[0].hunks.is_empty());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn resolve_git_conflict_hunk_stages_the_file_once_fully_resolved() {
        let dir = test_repo_dir("resolve-full");
        let repo = git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join("file.txt"), "<<<<<<< HEAD\nours change\n=======\ntheirs change\n>>>>>>> branch\n").unwrap();

        let folder = dir.to_str().unwrap();
        let resolved = resolve_git_conflict_hunk_blocking(folder, "file.txt", "0", ConflictSide::Ours).unwrap();
        assert!(resolved);

        let content = std::fs::read_to_string(dir.join("file.txt")).unwrap();
        assert_eq!(content, "ours change\n");

        let index = repo.index().unwrap();
        assert_eq!(index.conflicts().unwrap().count(), 0);
        assert!(index.get_path(Path::new("file.txt"), 0).is_some());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn resolve_git_conflict_hunk_leaves_the_file_unstaged_while_hunks_remain() {
        let dir = test_repo_dir("resolve-partial");
        git2::Repository::init(&dir).unwrap();
        std::fs::write(
            dir.join("file.txt"),
            "<<<<<<< HEAD\na1\n=======\nb1\n>>>>>>> branch\nmid\n<<<<<<< HEAD\na2\n=======\nb2\n>>>>>>> branch\n",
        )
        .unwrap();

        let folder = dir.to_str().unwrap();
        let resolved = resolve_git_conflict_hunk_blocking(folder, "file.txt", "0", ConflictSide::Ours).unwrap();
        assert!(!resolved);

        let content = std::fs::read_to_string(dir.join("file.txt")).unwrap();
        assert!(content.contains("<<<<<<<"), "second hunk's markers should remain");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn resolve_git_conflict_hunk_errors_on_an_unknown_hunk_id() {
        let dir = test_repo_dir("resolve-unknown");
        git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join("file.txt"), "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> branch\n").unwrap();

        let folder = dir.to_str().unwrap();
        let err = resolve_git_conflict_hunk_blocking(folder, "file.txt", "99", ConflictSide::Ours).unwrap_err();
        assert_eq!(err.code, "parse_error");

        std::fs::remove_dir_all(&dir).ok();
    }
}
