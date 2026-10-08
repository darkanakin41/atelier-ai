use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::commands::git_commits::format_git_time;
use crate::commands::git_status::repo_prefix;
use crate::AppError;
use serde::Serialize;
use std::path::Path;

// Blame walks the file's full history per line — cheap for a typical source
// file, but a naive blame on a very large generated/vendored file can take
// long enough to be felt as a UI freeze. This cutoff is the "basic safeguard"
// called for in #439: past it, both the local and remote paths refuse outright
// rather than trying and hanging.
const BLAME_MAX_LINES: usize = 5000;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub line: u32,
    pub commit_hash: String,
    pub author: String,
    pub date: String,
}

fn too_large_error(line_count: usize) -> AppError {
    AppError::git(format!(
        "file too large for blame ({line_count} lines, limit {BLAME_MAX_LINES})"
    ))
}

// `path` is relative to `folder`, but HEAD's tree and `blame_file` resolve
// paths from the repo root, which differs when `folder` is a subdirectory.
fn git_blame_blocking(folder: &str, path: &str) -> Result<Vec<BlameLine>, AppError> {
    let repo = git2::Repository::discover(folder)?;
    let path = &format!("{}{path}", repo_prefix(&repo, Path::new(folder)));
    let head_tree = repo.head()?.peel_to_tree()?;
    let entry = head_tree
        .get_path(Path::new(path))
        .map_err(|_| AppError::git(format!("{path}: not tracked at HEAD")))?;
    let blob = repo.find_blob(entry.id())?;
    // git2's `blame_file` blames the file as recorded in history, not any
    // uncommitted working-tree edit (unlike the `git blame` CLI the remote
    // path below shells out to, which is workdir-aware) — so the size
    // safeguard has to count the same committed content blame_file will
    // actually walk, not the working-tree file (which could differ in size
    // and would otherwise let an oversized dirty file slip past the check,
    // or needlessly refuse a file that's small at HEAD).
    let line_count = String::from_utf8_lossy(blob.content()).lines().count();
    if line_count > BLAME_MAX_LINES {
        return Err(too_large_error(line_count));
    }

    let blame = repo.blame_file(Path::new(path), None)?;
    let mut lines = Vec::with_capacity(line_count);
    for hunk in blame.iter() {
        let commit_id = hunk.final_commit_id();
        let commit = repo.find_commit(commit_id)?;
        let author = commit.author().name().unwrap_or_default().to_string();
        let time = commit.author().when();
        let date = format_git_time(time.seconds(), time.offset_minutes());
        let hash = commit_id.to_string();
        let start = hunk.final_start_line() as u32;
        for i in 0..hunk.lines_in_hunk() as u32 {
            lines.push(BlameLine {
                line: start + i,
                commit_hash: hash.clone(),
                author: author.clone(),
                date: date.clone(),
            });
        }
    }
    lines.sort_by_key(|l| l.line);
    Ok(lines)
}

#[tauri::command]
pub async fn read_git_blame(folder: String, path: String) -> Result<Vec<BlameLine>, AppError> {
    tauri::async_runtime::spawn_blocking(move || git_blame_blocking(&folder, &path))
        .await
        .map_err(AppError::io)?
}

// Checks the file's line count with `wc -l` before running blame, so a huge
// file is refused up front instead of paying for a full-history blame over
// SSH just to throw the result away. Counts the working-tree file itself
// (not `git show HEAD:<path>`) — unlike git2's HEAD-only blame_file on the
// local path, `git blame` here is workdir-aware, so the safeguard has to
// measure the same content it will actually blame or a dirty file grown
// past the file at HEAD could slip the check entirely.
fn build_remote_blame_command(folder: &str, path: &str) -> String {
    let f = remote_path_arg(folder);
    let p = remote_path_arg(path);
    let script = format!(
        "lines=$(cd {f} && wc -l < {p} 2>/dev/null); \
         if [ -n \"$lines\" ] && [ \"$lines\" -gt {BLAME_MAX_LINES} ]; then echo BLAME_TOO_LARGE 1>&2; exit 2; fi; \
         git -C {f} blame --porcelain --end-of-options {p}"
    );
    format!("bash -c {}", shell_quote(&script))
}

fn parse_git_tz_offset_minutes(tz: &str) -> i32 {
    if tz.len() != 5 {
        return 0;
    }
    let sign = if tz.starts_with('-') { -1 } else { 1 };
    let hours: i32 = tz[1..3].parse().unwrap_or(0);
    let mins: i32 = tz[3..5].parse().unwrap_or(0);
    sign * (hours * 60 + mins)
}

#[derive(Default, Clone)]
struct BlameCommitInfo {
    author: Option<String>,
    time: Option<i64>,
    tz: Option<i32>,
}

// Parses `git blame --porcelain`'s structured header format field by field —
// never regex, since a commit's author/summary can contain arbitrary text.
// Each source line gets its own "<hash> <orig-line> <final-line> [<count>]"
// header; full commit metadata (author/author-time/author-tz/...) is only
// emitted the first time a given hash appears, so it's cached by hash and
// reused for that commit's later lines. The header line is followed by a
// single "\t"-prefixed content line, which is what actually terminates one
// source line's record and triggers emitting the parsed BlameLine.
fn parse_git_blame_porcelain(text: &str) -> Vec<BlameLine> {
    let mut result = Vec::new();
    let mut commits: std::collections::HashMap<String, BlameCommitInfo> = std::collections::HashMap::new();
    let mut current_hash = String::new();
    let mut current_final_line: u32 = 0;

    for line in text.lines() {
        if line.starts_with('\t') {
            let info = commits.get(&current_hash).cloned().unwrap_or_default();
            let date = match (info.time, info.tz) {
                (Some(t), Some(tz)) => format_git_time(t, tz),
                _ => String::new(),
            };
            result.push(BlameLine {
                line: current_final_line,
                commit_hash: current_hash.clone(),
                author: info.author.unwrap_or_default(),
                date,
            });
            continue;
        }

        let mut parts = line.splitn(2, ' ');
        let first = parts.next().unwrap_or("");
        let rest = parts.next().unwrap_or("");

        if first.len() == 40 && first.bytes().all(|b| b.is_ascii_hexdigit()) {
            current_hash = first.to_string();
            let mut nums = rest.split_whitespace();
            let _orig_line = nums.next();
            current_final_line = nums.next().and_then(|s| s.parse().ok()).unwrap_or(current_final_line);
            commits.entry(current_hash.clone()).or_default();
        } else {
            match first {
                "author" => commits.entry(current_hash.clone()).or_default().author = Some(rest.to_string()),
                "author-time" => commits.entry(current_hash.clone()).or_default().time = rest.parse().ok(),
                "author-tz" => {
                    commits.entry(current_hash.clone()).or_default().tz = Some(parse_git_tz_offset_minutes(rest))
                }
                _ => {}
            }
        }
    }
    result.sort_by_key(|l| l.line);
    result
}

fn read_remote_git_blame_inner(host: &str, folder: &str, path: &str) -> Result<Vec<BlameLine>, AppError> {
    let output = ssh_exec(host, &build_remote_blame_command(folder, path))
        .output()
        .map_err(AppError::io)?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        if stderr.contains("BLAME_TOO_LARGE") {
            return Err(AppError::git(format!("file too large for blame (limit {BLAME_MAX_LINES} lines)")));
        }
        return Err(AppError::ssh(check_ssh_output(&output).unwrap_err()));
    }
    Ok(parse_git_blame_porcelain(&String::from_utf8_lossy(&output.stdout)))
}

#[tauri::command]
pub async fn read_remote_git_blame(host: String, folder: String, path: String) -> Result<Vec<BlameLine>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_blame_inner(&host, &folder, &path))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blame_test_repo(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atelier-blame-test-{}-{}-{:?}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let repo = git2::Repository::init(&dir).unwrap();
        {
            let mut config = repo.config().unwrap();
            config.set_str("user.name", "Test").unwrap();
            config.set_str("user.email", "test@example.com").unwrap();
        }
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
        std::fs::write(dir.join("tracked.txt"), "line one\nline TWO\n").unwrap();
        {
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("tracked.txt")).unwrap();
            let tree_id = index.write_tree().unwrap();
            index.write().unwrap();
            let tree = repo.find_tree(tree_id).unwrap();
            let parent = repo.head().unwrap().peel_to_commit().unwrap();
            let sig = git2::Signature::now("Second", "second@example.com").unwrap();
            repo.commit(Some("HEAD"), &sig, &sig, "second", &tree, &[&parent]).unwrap();
        }
        dir
    }

    #[test]
    fn local_blame_attributes_each_line_to_its_last_change() {
        let dir = blame_test_repo("basic");
        let lines = git_blame_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].line, 1);
        assert!(lines[0].date.contains('T'));
        assert_eq!(lines[1].line, 2);
        assert_eq!(lines[1].author, "Second");
        assert_ne!(lines[0].commit_hash, lines[1].commit_hash);
        std::fs::remove_dir_all(&dir).ok();
    }

    // Commits `content` for `filename` on top of whatever `dir` already has
    // checked out — used to grow a tracked file past the line cutoff, since
    // the safeguard counts the committed (HEAD) blob, not any uncommitted
    // working-tree edit (`blame_file` itself only ever walks committed
    // history — see the comment on `git_blame_blocking`).
    fn commit_file(dir: &std::path::Path, filename: &str, content: &str) {
        let repo = git2::Repository::open(dir).unwrap();
        std::fs::write(dir.join(filename), content).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new(filename)).unwrap();
        let tree_id = index.write_tree().unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let parent = repo.head().unwrap().peel_to_commit().unwrap();
        let sig = git2::Signature::now("Third", "third@example.com").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "grow", &tree, &[&parent]).unwrap();
    }

    #[test]
    fn local_blame_refuses_files_over_the_line_cutoff() {
        let dir = blame_test_repo("too-large");
        let big_content = "x\n".repeat(BLAME_MAX_LINES + 1);
        commit_file(&dir, "tracked.txt", &big_content);
        let err = git_blame_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap_err();
        assert_eq!(err.code, "git_error");
        assert!(err.message.contains("too large"));
        std::fs::remove_dir_all(&dir).ok();
    }

    // The safeguard counts the committed blob, so an oversized file that
    // exists only in the working tree (never committed) must not be caught
    // by the line-count check here — it fails later, for the unrelated
    // reason that the path isn't tracked at HEAD at all.
    #[test]
    fn local_blame_does_not_count_uncommitted_working_tree_content_toward_the_cutoff() {
        let dir = blame_test_repo("uncommitted-large");
        let big_content = "x\n".repeat(BLAME_MAX_LINES + 1);
        std::fs::write(dir.join("tracked.txt"), &big_content).unwrap();
        let lines = git_blame_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap();
        // Blames the last *committed* version (2 lines), not the dirty 5001-line workdir file.
        assert_eq!(lines.len(), 2);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_blame_resolves_a_folder_relative_path_in_a_subdirectory_workspace() {
        let dir = blame_test_repo("subdir");
        std::fs::create_dir_all(dir.join("apps/web")).unwrap();
        commit_file(&dir, "apps/web/page.txt", "one\ntwo\nthree\n");
        let lines = git_blame_blocking(dir.join("apps/web").to_str().unwrap(), "page.txt").unwrap();
        assert_eq!(lines.len(), 3);
        assert!(lines.iter().all(|l| l.author == "Third"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_blame_on_a_path_not_tracked_at_head_is_a_git_error() {
        let dir = blame_test_repo("missing-file");
        let err = git_blame_blocking(dir.to_str().unwrap(), "does_not_exist.txt").unwrap_err();
        assert_eq!(err.code, "git_error");
        assert!(err.message.contains("not tracked at HEAD"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_blame_on_a_repo_with_no_commits_is_a_git_error() {
        let dir = std::env::temp_dir().join(format!(
            "atelier-blame-test-empty-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        git2::Repository::init(&dir).unwrap();

        let err = git_blame_blocking(dir.to_str().unwrap(), "tracked.txt").unwrap_err();
        assert_eq!(err.code, "git_error");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn parse_git_tz_offset_minutes_parses_positive_and_negative() {
        assert_eq!(parse_git_tz_offset_minutes("+0200"), 120);
        assert_eq!(parse_git_tz_offset_minutes("-0530"), -330);
        assert_eq!(parse_git_tz_offset_minutes("+0000"), 0);
    }

    #[test]
    fn parse_git_tz_offset_minutes_defaults_malformed_to_zero() {
        assert_eq!(parse_git_tz_offset_minutes(""), 0);
        assert_eq!(parse_git_tz_offset_minutes("garbage"), 0);
    }

    const PORCELAIN_SAMPLE: &str = "\
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 1 1 2
author Alice
author-mail <alice@example.com>
author-time 1700000000
author-tz +0200
committer Alice
committer-mail <alice@example.com>
committer-time 1700000000
committer-tz +0200
summary initial
filename tracked.txt
\tline one
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 2 2
\tline two (still Alice)
bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb 2 3 1
author Bob
author-mail <bob@example.com>
author-time 1700100000
author-tz -0500
committer Bob
committer-mail <bob@example.com>
committer-time 1700100000
committer-tz -0500
summary second
filename tracked.txt
\tline three
";

    #[test]
    fn parse_git_blame_porcelain_attributes_lines_to_the_right_commit() {
        let lines = parse_git_blame_porcelain(PORCELAIN_SAMPLE);
        assert_eq!(lines.len(), 3);

        assert_eq!(lines[0].line, 1);
        assert_eq!(lines[0].author, "Alice");
        assert_eq!(lines[0].commit_hash, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");

        // A hash reused without repeated metadata still resolves to the same author.
        assert_eq!(lines[1].line, 2);
        assert_eq!(lines[1].author, "Alice");

        assert_eq!(lines[2].line, 3);
        assert_eq!(lines[2].author, "Bob");
        assert_eq!(lines[2].commit_hash, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    }

    #[test]
    fn parse_git_blame_porcelain_formats_author_time_with_its_own_timezone() {
        let lines = parse_git_blame_porcelain(PORCELAIN_SAMPLE);
        assert!(lines[0].date.starts_with("2023-11-15"));
        assert!(lines[0].date.ends_with("+02:00"));
        assert!(lines[2].date.ends_with("-05:00"));
    }

    #[test]
    fn parse_git_blame_porcelain_empty_input_is_empty() {
        assert!(parse_git_blame_porcelain("").is_empty());
    }

    #[test]
    fn build_remote_blame_command_guards_the_path_with_a_line_count_check() {
        let cmd = build_remote_blame_command("/srv/app", "src/main.rs");
        assert!(cmd.contains("wc -l"));
        assert!(cmd.contains("BLAME_TOO_LARGE"));
        assert!(cmd.contains("blame --porcelain"));
        assert!(cmd.contains("'src/main.rs'"));
        // Must count the working-tree file blame itself will walk, not the
        // committed blob at HEAD — otherwise a dirty file grown past the
        // cutoff would slip the check (see git_blame_blocking's local
        // equivalent of this same "checked wrong version" bug).
        assert!(!cmd.contains("show"));
        assert!(!cmd.contains("HEAD:"));
    }

    #[test]
    fn read_remote_git_blame_inner_returns_err_for_unreachable_host() {
        // Only covers the error path: an unreachable SSH host yields Err.
        // SSH command construction is not asserted here.
        let result = read_remote_git_blame_inner("nonexistent-host-for-test", "/tmp", "a.txt");
        assert!(result.is_err());
    }
}
