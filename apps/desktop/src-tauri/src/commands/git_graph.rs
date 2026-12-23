use crate::commands::git_backend::{discover_repo, read_remote_git};
use crate::commands::ssh::remote_path_arg;
use crate::AppError;
use serde::Serialize;
use std::collections::HashMap;

// ── Layout spike note (#436) ────────────────────────────────────────────────
// Evaluated pulling a DAG-layout library (e.g. dagre) vs. hand-rolling lane
// assignment. Chose hand-rolled: the shape of the problem — assign each commit
// a "lane" (column) such that a line from a commit to its parent stays in one
// lane until they diverge, matching `git log --graph` — is a small, well-known
// algorithm (a handful of lines), not a generic graph-layout problem needing a
// library's constraint solver. A dependency would also need approval in
// pnpm-workspace.yaml's allowBuilds gate for no real benefit at the commit
// counts this renders (dozens to low hundreds, per the acceptance criteria —
// not full history). The lane-assignment algorithm itself lives in
// `apps/desktop/src/lib/gitGraphLayout.ts` on the frontend, kept pure and unit
// tested per this repo's testing conventions; this module only supplies the
// commit/parent/ref data it lays out.

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GraphCommit {
    pub hash: String,
    pub parents: Vec<String>,
    pub refs: Vec<String>,
    pub author: String,
    pub date: String,
    pub message: String,
}

pub const GRAPH_COMMIT_LIMIT: u32 = 200;

fn format_commit_time(time: git2::Time) -> String {
    let offset = chrono::FixedOffset::east_opt(time.offset_minutes() * 60)
        .unwrap_or_else(|| chrono::FixedOffset::east_opt(0).unwrap());
    chrono::DateTime::<chrono::Utc>::from_timestamp(time.seconds(), 0)
        .unwrap_or_default()
        .with_timezone(&offset)
        .to_rfc3339()
}

// Maps each commit oid reachable from a branch/tag ref to the short ref
// name(s) pointing at it, so the graph can decorate a node the way `git log
// --decorate` does. Only branches/tags are collected (not HEAD itself, which
// is redundant with the current branch's own ref).
fn refs_by_target(repo: &git2::Repository) -> Result<HashMap<String, Vec<String>>, git2::Error> {
    let mut map: HashMap<String, Vec<String>> = HashMap::new();
    for reference in repo.references()?.flatten() {
        if !(reference.is_branch() || reference.is_remote() || reference.is_tag()) {
            continue;
        }
        let (Some(name), Some(target)) = (reference.shorthand(), reference.target()) else { continue };
        map.entry(target.to_string()).or_default().push(name.to_string());
    }
    Ok(map)
}

// Walks every local branch tip (not just HEAD) in topological order, so
// merges between branches show up as a single connected graph rather than
// only the current branch's ancestry.
fn git_commit_graph(folder: &str, limit: u32) -> Result<Vec<GraphCommit>, git2::Error> {
    let Some(repo) = discover_repo(folder)? else { return Ok(Vec::new()) };
    let mut refs = refs_by_target(&repo)?;

    let mut revwalk = repo.revwalk()?;
    revwalk.push_glob("refs/heads/*")?;
    revwalk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)?;

    let limit = if limit == 0 { GRAPH_COMMIT_LIMIT } else { limit } as usize;
    revwalk
        .take(limit)
        .map(|oid| {
            let oid = oid?;
            let commit = repo.find_commit(oid)?;
            let author = commit.author().name().unwrap_or_default().to_string();
            let message = commit.summary().unwrap_or_default().to_string();
            Ok(GraphCommit {
                hash: oid.to_string(),
                parents: commit.parent_ids().map(|id| id.to_string()).collect(),
                refs: refs.remove(&oid.to_string()).unwrap_or_default(),
                author,
                date: format_commit_time(commit.time()),
                message,
            })
        })
        .collect()
}

#[tauri::command]
pub async fn read_git_commit_graph(folder: String, limit: u32) -> Result<Vec<GraphCommit>, AppError> {
    Ok(tauri::async_runtime::spawn_blocking(move || git_commit_graph(&folder, limit)).await.map_err(AppError::io)??)
}

fn build_remote_commit_graph_command(folder: &str, limit: u32) -> String {
    let f = remote_path_arg(folder);
    let limit = if limit == 0 { GRAPH_COMMIT_LIMIT } else { limit };
    format!(
        "git -C {f} log --branches --topo-order --max-count={limit} --date=iso-strict \
         --pretty=format:%H{sep}%P{sep}%D{sep}%an{sep}%ad{sep}%s%x1e",
        sep = crate::commands::ssh::GIT_LOG_FIELD_SEP,
    )
}

// `%D`'s ref list is comma-space separated ("HEAD -> main, origin/main, tag:
// v1.0") — a structural split, not a regex, since ref names can't themselves
// contain ", " (git disallows spaces in ref names).
fn parse_ref_names(raw: &str) -> Vec<String> {
    raw.split(", ")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.strip_prefix("HEAD -> ").unwrap_or(s))
        .map(|s| s.strip_prefix("tag: ").unwrap_or(s).to_string())
        .collect()
}

// Parses `build_remote_commit_graph_command`'s output via the shared
// `split_git_log_records` convention (see ssh.rs). `%P` (parent hashes) is
// space-separated, which is safe here because a hash itself never contains
// whitespace.
fn parse_commit_graph_records(text: &str) -> Vec<GraphCommit> {
    crate::commands::ssh::split_git_log_records(text, 6)
        .filter_map(|fields| {
            let mut fields = fields.into_iter();
            let hash = fields.next()?.to_string();
            let parents = fields.next()?.split(' ').filter(|s| !s.is_empty()).map(String::from).collect();
            let refs = parse_ref_names(fields.next()?);
            let author = fields.next()?.to_string();
            let date = fields.next()?.to_string();
            let message = fields.next().unwrap_or_default().to_string();
            Some(GraphCommit { hash, parents, refs, author, date, message })
        })
        .collect()
}

fn read_remote_git_commit_graph_inner(host: &str, folder: &str, limit: u32) -> Result<Vec<GraphCommit>, AppError> {
    let text = read_remote_git(host, folder, &build_remote_commit_graph_command(folder, limit))?;
    Ok(parse_commit_graph_records(&text))
}

#[tauri::command]
pub async fn read_remote_git_commit_graph(host: String, folder: String, limit: u32) -> Result<Vec<GraphCommit>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_commit_graph_inner(&host, &folder, limit))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn graph_test_repo(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atelier-graph-test-{}-{}-{:?}",
            tag,
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let repo = git2::Repository::init_opts(&dir, git2::RepositoryInitOptions::new().initial_head("main")).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "Test").unwrap();
        config.set_str("user.email", "test@example.com").unwrap();
        dir
    }

    fn commit_file(repo: &git2::Repository, name: &str, content: &str, message: &str, parents: &[&git2::Commit]) -> git2::Oid {
        let dir = repo.workdir().unwrap();
        std::fs::write(dir.join(name), content).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(std::path::Path::new(name)).unwrap();
        let tree_id = index.write_tree().unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let sig = git2::Signature::now("Test", "test@example.com").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, message, &tree, parents).unwrap()
    }

    #[test]
    fn local_graph_reports_parents_and_branch_ref_for_a_merge() {
        let dir = graph_test_repo("merge");
        let repo = git2::Repository::open(&dir).unwrap();

        let base_oid = commit_file(&repo, "a.txt", "base", "base", &[]);
        let base = repo.find_commit(base_oid).unwrap();

        repo.branch("feature", &base, false).unwrap();
        repo.set_head("refs/heads/feature").unwrap();
        repo.checkout_head(None).unwrap();
        let feature_oid = commit_file(&repo, "b.txt", "feature", "feature commit", &[&base]);
        let feature = repo.find_commit(feature_oid).unwrap();

        repo.set_head("refs/heads/main").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        let merge_oid = commit_file(&repo, "c.txt", "merge", "merge feature", &[&base, &feature]);

        let graph = git_commit_graph(dir.to_str().unwrap(), 0).unwrap();
        std::fs::remove_dir_all(&dir).ok();

        let merge = graph.iter().find(|c| c.hash == merge_oid.to_string()).unwrap();
        assert_eq!(merge.parents, vec![base_oid.to_string(), feature_oid.to_string()]);

        let feature_node = graph.iter().find(|c| c.hash == feature_oid.to_string()).unwrap();
        assert!(feature_node.refs.contains(&"feature".to_string()));
    }

    #[test]
    fn local_graph_on_missing_repo_yields_empty() {
        let empty = git_commit_graph("/definitely/not/a/repo", 0).unwrap();
        assert!(empty.is_empty());
    }

    #[test]
    fn parse_ref_names_strips_head_arrow_and_tag_prefix() {
        let refs = parse_ref_names("HEAD -> main, origin/main, tag: v1.0");
        assert_eq!(refs, vec!["main".to_string(), "origin/main".to_string(), "v1.0".to_string()]);
    }

    #[test]
    fn parse_ref_names_on_empty_yields_empty() {
        assert!(parse_ref_names("").is_empty());
    }

    use crate::commands::ssh::{GIT_LOG_FIELD_SEP as GRAPH_FIELD_SEP, GIT_LOG_RECORD_SEP as GRAPH_RECORD_SEP};

    #[test]
    fn parse_commit_graph_records_splits_delimited_fields_including_multiple_parents() {
        let text = format!(
            "aaa{sep}bbb ccc{sep}HEAD -> main{sep}Jane Doe{sep}2024-01-02T00:00:00+00:00{sep}merge branches{rec}",
            sep = GRAPH_FIELD_SEP,
            rec = GRAPH_RECORD_SEP,
        );
        let records = parse_commit_graph_records(&text);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].hash, "aaa");
        assert_eq!(records[0].parents, vec!["bbb".to_string(), "ccc".to_string()]);
        assert_eq!(records[0].refs, vec!["main".to_string()]);
        assert_eq!(records[0].author, "Jane Doe");
        assert_eq!(records[0].message, "merge branches");
    }

    #[test]
    fn parse_commit_graph_records_handles_a_root_commit_with_no_parents() {
        let text = format!(
            "aaa{sep}{sep}{sep}Jane Doe{sep}2024-01-01T00:00:00+00:00{sep}root{rec}",
            sep = GRAPH_FIELD_SEP,
            rec = GRAPH_RECORD_SEP,
        );
        let records = parse_commit_graph_records(&text);
        assert_eq!(records.len(), 1);
        assert!(records[0].parents.is_empty());
        assert!(records[0].refs.is_empty());
    }

    #[test]
    fn parse_commit_graph_records_on_empty_input_yields_empty() {
        assert!(parse_commit_graph_records("").is_empty());
    }

    #[test]
    fn parse_commit_graph_records_skips_a_record_missing_required_fields() {
        let text = format!("onlyhash{rec}", rec = GRAPH_RECORD_SEP);
        assert!(parse_commit_graph_records(&text).is_empty());
    }

    #[test]
    fn parse_commit_graph_records_splits_multiple_records_in_one_blob() {
        let text = format!(
            "aaa{sep}{sep}{sep}Jane{sep}2024-01-02T00:00:00+00:00{sep}second{rec}bbb{sep}{sep}{sep}John{sep}2024-01-01T00:00:00+00:00{sep}first{rec}",
            sep = GRAPH_FIELD_SEP,
            rec = GRAPH_RECORD_SEP,
        );
        let records = parse_commit_graph_records(&text);
        assert_eq!(records.len(), 2);
        assert_eq!(records[0].hash, "aaa");
        assert_eq!(records[1].hash, "bbb");
    }

    #[test]
    fn build_remote_commit_graph_command_embeds_a_caller_supplied_limit() {
        let cmd = build_remote_commit_graph_command("/repo", 50);
        assert!(cmd.contains("--max-count=50"));
    }

    #[test]
    fn build_remote_commit_graph_command_falls_back_to_default_limit_when_zero() {
        let cmd = build_remote_commit_graph_command("/repo", 0);
        assert!(cmd.contains(&format!("--max-count={}", GRAPH_COMMIT_LIMIT)));
    }

    #[test]
    fn local_graph_reports_a_broken_repository_and_lost_history() {
        use crate::commands::git_test_support::{broken_repo, commit_log_test_repo, remove_object};
        let broken = broken_repo("graph-broken");
        assert!(git_commit_graph(broken.to_str().unwrap(), 0).is_err());
        let (lost, hashes) = commit_log_test_repo("graph-lost", 2);
        remove_object(&lost, &hashes[1]);
        assert!(git_commit_graph(lost.to_str().unwrap(), 0).is_err());
        std::fs::remove_dir_all(&broken).ok();
        std::fs::remove_dir_all(&lost).ok();
    }

    #[test]
    fn local_graph_of_a_repository_without_commits_is_empty() {
        let dir = graph_test_repo("unborn");
        assert!(git_commit_graph(dir.to_str().unwrap(), 0).unwrap().is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn remote_graph_of_a_repository_without_commits_is_empty() {
        let dir = graph_test_repo("remote-unborn");
        let command = build_remote_commit_graph_command(dir.to_str().unwrap(), 0);
        assert_eq!(crate::commands::git_test_support::read_as_remote(&dir, &command).unwrap(), "");
        std::fs::remove_dir_all(&dir).ok();
    }
}
