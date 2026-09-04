use crate::commands::git_status::is_repo_not_found;
use crate::commands::ssh::{check_ssh_output, remote_path_arg, ssh_exec};
use crate::AppError;
use serde::Serialize;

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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_support::commit_log_test_repo;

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
    fn remote_git_commit_log_inner_returns_err_for_unreachable_host() {
        let result = read_remote_git_commit_log_inner("nonexistent-host-for-test", "/tmp", 0, 50);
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
}
