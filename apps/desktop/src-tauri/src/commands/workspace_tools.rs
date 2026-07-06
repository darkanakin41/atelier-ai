use crate::commands::ssh::{check_ssh_output, ssh_exec};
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
        let safe = path.replace('\'', "'\\''");
        let Ok(out) = ssh_exec(host, &format!("cat '{}' 2>/dev/null", safe)).output()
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
    let safe = folder.replace('\'', "'\\''");
    let cmd = format!(
        "pm=npm; [ -f '{f}/pnpm-lock.yaml' ] && pm=pnpm; [ -f '{f}/yarn.lock' ] && pm=yarn; echo \"$pm\"; cat '{f}/package.json' 2>/dev/null || echo '{{}}'",
        f = safe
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
    let safe = folder.replace('\'', "'\\''");
    let output = ssh_exec(host, &format!("cat '{}/Makefile' 2>/dev/null", safe))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;

    let content = String::from_utf8_lossy(&output.stdout);
    let mut visited = HashSet::new();
    visited.insert(format!("{}/Makefile", folder.trim_end_matches('/')));
    let mut targets = collect_remote_makefile_targets(host, &safe, &content, &mut visited);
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

fn read_remote_git_status_inner(host: &str, folder: &str) -> Result<std::collections::HashMap<String, String>, AppError> {
    let safe = folder.replace('\'', "'\\''");
    let output = ssh_exec(host, &format!("git -C '{}' status --porcelain 2>/dev/null", safe))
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
}
