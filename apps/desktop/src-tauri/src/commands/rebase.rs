// Interactive rebase: reorder, squash/fixup, drop (#437). Scope is
// intentionally narrow — no edit-in-place pause, no reword-in-place, no
// split — matching the milestone's non-goals.
//
// Both local and remote drive a REAL `git rebase -i`, not a hand-rolled
// cherry-pick sequence: git itself computes and owns the in-progress state
// under `.git/rebase-merge`, which is exactly what `rebase_state_from_repo`/
// `remote_git_rebase_state_inner` read back — so "resume after an Atelier
// restart" needs no bespoke persisted state of our own, and `--continue`/
// `--abort` are git's own well-tested implementations, not ours. The
// interactive plan is fed to `git rebase -i` non-interactively by pointing
// `GIT_SEQUENCE_EDITOR` at a small copy command that overwrites git's
// generated todo file with our own — the standard scripted-interactive-
// rebase trick. `GIT_EDITOR=true` accepts the default squash/fixup message
// (concatenated/discarded) without opening an editor, consistent with the
// "no reword-in-place" non-goal.
//
// A conflict during application leaves the real rebase paused — the
// frontend detects that via `conflicted` and hands off to
// `commands::conflict_resolution`'s shared pick-a-side UI (it reads/writes
// the same git2 index conflicts regardless of which operation produced
// them), then calls `continue_git_rebase` once resolved.
use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec, GIT_LOG_FIELD_SEP};
use crate::commands::workspace_tools::{
    format_commit_time, git_error_message, folder_git_command, parse_commit_log_records, run_local_git, CommitLogEntry,
};
use crate::AppError;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum RebaseAction {
    Pick,
    Squash,
    Fixup,
    Drop,
}

impl RebaseAction {
    fn todo_verb(self) -> &'static str {
        match self {
            RebaseAction::Pick => "pick",
            RebaseAction::Squash => "squash",
            RebaseAction::Fixup => "fixup",
            RebaseAction::Drop => "drop",
        }
    }
}

#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RebasePlanStep {
    pub hash: String,
    pub action: RebaseAction,
}

#[derive(Serialize, Default, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RebaseState {
    pub in_progress: bool,
    pub conflicted: bool,
}

// ---------------------------------------------------------------------------
// Shared (plan validation + todo generation — used by both local and remote)
// ---------------------------------------------------------------------------

fn merge_commit_error() -> AppError {
    AppError::parse(
        "This range includes a merge commit — interactive rebase across merges isn't supported here. Choose a base after the merge, or resolve from a terminal.",
    )
}

/// Defense in depth: `base` is free text the operator types into the plan
/// form. Every call site already resolves it via `git2::revparse_single` /
/// `git log <base>..HEAD` / `git rev-list --merges <base>..HEAD` *before*
/// `base` ever reaches `git rebase -i <base>` in argv option position, which
/// blocks a `-`-leading value from being parsed as an option — but that
/// safety is emergent from call ordering, not guaranteed by any one of them.
/// Rejecting it explicitly here makes it an invariant instead.
fn reject_option_like_base(base: &str) -> Result<(), AppError> {
    if base.starts_with('-') {
        return Err(AppError::parse("Base ref can't start with '-'."));
    }
    Ok(())
}

/// A plan must pick/squash/fixup/drop exactly the candidate commits (no
/// stale hashes, nothing missing — the candidate list may have moved on
/// since the plan was built), and every squash/fixup must have something
/// preceding it in the plan to combine into (dropped steps don't count).
fn validate_plan(candidates: &[CommitLogEntry], plan: &[RebasePlanStep]) -> Result<(), AppError> {
    let candidate_hashes: std::collections::BTreeSet<&str> = candidates.iter().map(|c| c.hash.as_str()).collect();
    let plan_hashes: std::collections::BTreeSet<&str> = plan.iter().map(|s| s.hash.as_str()).collect();
    if plan.len() != plan_hashes.len() {
        return Err(AppError::parse("Rebase plan lists the same commit more than once."));
    }
    if plan_hashes != candidate_hashes {
        return Err(AppError::parse("Rebase plan doesn't match the current commit range — reload and try again."));
    }

    let mut seen_commit = false;
    for step in plan {
        match step.action {
            RebaseAction::Drop => {}
            RebaseAction::Pick => seen_commit = true,
            RebaseAction::Squash | RebaseAction::Fixup => {
                if !seen_commit {
                    return Err(AppError::parse(
                        "A squash/fixup step needs a preceding commit in the plan to combine into.",
                    ));
                }
                seen_commit = true;
            }
        }
    }
    if !seen_commit {
        // git itself permits dropping every commit (the branch just resets
        // to `base`) — this is Atelier choosing not to offer that shortcut
        // through this plan editor, not a git constraint.
        return Err(AppError::parse("Dropping every commit isn't supported here — check out the base commit directly instead."));
    }
    Ok(())
}

/// Builds a standard interactive-rebase todo file: one `<verb> <hash> <subject>`
/// line per plan step, in plan order. The trailing subject is documentation
/// only (git identifies the step purely by hash) but is included for
/// readability if a paused rebase is ever inspected from a terminal.
fn build_rebase_todo(candidates: &[CommitLogEntry], plan: &[RebasePlanStep]) -> String {
    let by_hash: HashMap<&str, &CommitLogEntry> = candidates.iter().map(|c| (c.hash.as_str(), c)).collect();
    let mut todo = String::new();
    for step in plan {
        let message = by_hash.get(step.hash.as_str()).map(|c| c.message.as_str()).unwrap_or_default();
        todo.push_str(&format!("{} {} {}\n", step.action.todo_verb(), step.hash, message));
    }
    todo
}

// ---------------------------------------------------------------------------
// Local (git2 for reads/state, real `git rebase -i` subprocess to apply)
// ---------------------------------------------------------------------------

// Untracked files are deliberately excluded: `git rebase` never touches them,
// so blocking on one would send the user to "commit or stash" for a file
// that isn't actually in the rebase's way.
fn dirty_working_tree(repo: &git2::Repository) -> Result<bool, AppError> {
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(false);
    Ok(!repo.statuses(Some(&mut opts))?.is_empty())
}

fn index_has_conflicts(repo: &git2::Repository) -> bool {
    repo.index().and_then(|index| index.conflicts().map(|c| c.count() > 0)).unwrap_or(false)
}

/// Reads git's OWN on-disk rebase state — `<gitdir>/rebase-merge` or
/// `rebase-apply` — rather than any state Atelier persists itself. This is
/// what makes "resume after an Atelier restart" free: a fresh process
/// re-discovering the repo sees exactly what a real `git status` would.
fn rebase_state_from_repo(folder: &str) -> RebaseState {
    let Ok(repo) = git2::Repository::discover(folder) else { return RebaseState::default() };
    let git_dir = repo.path();
    let in_progress = git_dir.join("rebase-merge").is_dir() || git_dir.join("rebase-apply").is_dir();
    RebaseState { in_progress, conflicted: index_has_conflicts(&repo) }
}

fn list_git_rebase_commits_blocking(folder: &str, base: &str) -> Result<Vec<CommitLogEntry>, AppError> {
    reject_option_like_base(base)?;
    let repo = git2::Repository::discover(folder)?;
    let base_oid = repo.revparse_single(base)?.peel_to_commit()?.id();
    let head_oid = repo.head()?.peel_to_commit()?.id();
    if base_oid == head_oid {
        return Ok(Vec::new());
    }
    let mut walk = repo.revwalk()?;
    walk.push(head_oid)?;
    walk.hide(base_oid)?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL)?;

    let mut entries = Vec::new();
    for oid in walk {
        let commit = repo.find_commit(oid?)?;
        // `git rebase -i` (without `--rebase-merges`, which this scope
        // doesn't support) rejects a `pick` of a merge commit outright —
        // reject the whole range up front rather than failing partway
        // through an already-started rebase.
        if commit.parent_count() > 1 {
            return Err(merge_commit_error());
        }
        entries.push(CommitLogEntry {
            hash: commit.id().to_string(),
            author: commit.author().name().unwrap_or_default().to_string(),
            date: format_commit_time(commit.time()),
            message: commit.summary().unwrap_or_default().to_string(),
        });
    }
    // The revwalk above visits HEAD's ancestry newest-first; a rebase plan
    // reads naturally oldest-first (the order they'll be replayed in).
    entries.reverse();
    Ok(entries)
}

#[tauri::command]
pub async fn list_git_rebase_commits(folder: String, base: String) -> Result<Vec<CommitLogEntry>, AppError> {
    tauri::async_runtime::spawn_blocking(move || list_git_rebase_commits_blocking(&folder, &base))
        .await
        .map_err(AppError::io)?
}

fn git_rebase_state_blocking(folder: &str) -> RebaseState {
    rebase_state_from_repo(folder)
}

#[tauri::command]
pub async fn git_rebase_state(folder: String) -> RebaseState {
    tauri::async_runtime::spawn_blocking(move || git_rebase_state_blocking(&folder)).await.unwrap_or_default()
}

fn write_temp_todo(content: &str) -> Result<PathBuf, AppError> {
    let path = std::env::temp_dir().join(format!(
        "atelier-rebase-todo-{}-{:?}.txt",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()
    ));
    std::fs::write(&path, content)?;
    Ok(path)
}

// `$ErrorActionPreference = 'Stop'` plus the explicit `exit 1` are load-
// bearing, not defensive fluff: `Copy-Item` failure is by default a
// *non-terminating* PowerShell error, so `powershell -File` would otherwise
// exit 0 on a failed copy — git would then treat that as "the user finished
// editing the todo" and silently proceed with its OWN auto-generated
// default (pick every commit, original order) instead of erroring. That
// would apply nothing the user asked for while reporting success.
#[cfg(windows)]
const SEQ_EDITOR_PS1: &str = "param([string]$dest)\n$ErrorActionPreference = 'Stop'\ntry {\n    Copy-Item -Force -LiteralPath $env:ATELIER_REBASE_TODO_SRC -Destination $dest\n} catch {\n    exit 1\n}\n";

/// Writes a fresh, uniquely-named helper script per call (alongside the
/// prepared todo, and cleaned up together with it) rather than one shared
/// stable path: a shared path rewritten on every call is a race — a second
/// concurrent rebase (another workspace, another Atelier instance) could
/// truncate the file in the window between this call's `git` spawning
/// `powershell -File` and PowerShell actually reading it, making that copy
/// silently fail (see the doc comment on `SEQ_EDITOR_PS1` for why a failed
/// copy is dangerous, not just inconvenient). The prepared todo's path
/// travels via `ATELIER_REBASE_TODO_SRC` rather than being embedded in the
/// `GIT_SEQUENCE_EDITOR` command string itself: git's own argv tokenizing of
/// that string mishandles a Windows path's backslashes when unquoted
/// (verified empirically), where an env var passes through untouched.
#[cfg(windows)]
fn write_seq_editor_script() -> Result<PathBuf, AppError> {
    let path = std::env::temp_dir().join(format!(
        "atelier-rebase-seq-editor-{}-{:?}.ps1",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()
    ));
    std::fs::write(&path, SEQ_EDITOR_PS1)?;
    Ok(path)
}

#[cfg(windows)]
fn run_local_rebase_i(folder: &str, base: &str, todo_path: &Path) -> Result<std::process::Output, AppError> {
    let script = write_seq_editor_script()?;
    let mut cmd = folder_git_command(folder, &["rebase", "-i", base]);
    cmd.env("GIT_EDITOR", "true");
    cmd.env("GIT_SEQUENCE_EDITOR", format!("powershell -NoProfile -ExecutionPolicy Bypass -File \"{}\"", script.display()));
    cmd.env("ATELIER_REBASE_TODO_SRC", todo_path);
    let output = cmd.output().map_err(AppError::io);
    let _ = std::fs::remove_file(&script);
    output
}

/// Unix: `cp` is a universal POSIX tool, so the prepared todo's path can be
/// embedded directly in the command (no Windows-style tokenizing hazard).
#[cfg(not(windows))]
fn run_local_rebase_i(folder: &str, base: &str, todo_path: &Path) -> Result<std::process::Output, AppError> {
    let mut cmd = folder_git_command(folder, &["rebase", "-i", base]);
    cmd.env("GIT_EDITOR", "true");
    cmd.env("GIT_SEQUENCE_EDITOR", format!("cp \"{}\"", todo_path.display()));
    cmd.output().map_err(AppError::io)
}

fn apply_git_rebase_blocking(folder: &str, base: &str, plan: Vec<RebasePlanStep>) -> Result<RebaseState, AppError> {
    let repo = git2::Repository::discover(folder)?;

    if rebase_state_from_repo(folder).in_progress {
        return Err(AppError::new("rebase_in_progress", "A rebase is already in progress — continue or abort it first."));
    }
    if dirty_working_tree(&repo)? {
        return Err(AppError::new("dirty_working_tree", "Commit or stash your changes before starting a rebase."));
    }

    let candidates = list_git_rebase_commits_blocking(folder, base)?;
    validate_plan(&candidates, &plan)?;

    let todo = build_rebase_todo(&candidates, &plan);
    let todo_path = write_temp_todo(&todo)?;
    let output = run_local_rebase_i(folder, base, &todo_path);
    let _ = std::fs::remove_file(&todo_path);
    let output = output?;

    let state = rebase_state_from_repo(folder);
    if !output.status.success() && !state.conflicted {
        // A non-zero exit that left the rebase in progress but *not* on a
        // plain conflict (an empty pick, a failing hook, ...) still needs
        // its message surfaced — silently returning `Ok` here would show
        // "Rebase in progress." with no explanation and no way to know
        // Continue is going to fail the same way. `state.in_progress` is
        // left untouched either way, so the frontend's next state read
        // (after showing this error) still finds the real paused rebase and
        // its Abort control — this never leaves the user stuck.
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::git(git_error_message("rebase", &stdout, &stderr, output.status)));
    }
    Ok(state)
}

#[tauri::command]
pub async fn apply_git_rebase(folder: String, base: String, plan: Vec<RebasePlanStep>) -> Result<RebaseState, AppError> {
    tauri::async_runtime::spawn_blocking(move || apply_git_rebase_blocking(&folder, &base, plan))
        .await
        .map_err(AppError::io)?
}

fn continue_git_rebase_blocking(folder: &str) -> Result<RebaseState, AppError> {
    let existing = rebase_state_from_repo(folder);
    if !existing.in_progress {
        return Err(AppError::new("no_rebase_in_progress", "No rebase is in progress."));
    }
    if existing.conflicted {
        return Err(AppError::new("unresolved_conflicts", "Resolve the remaining conflicts before continuing."));
    }

    let output = folder_git_command(folder, &["rebase", "--continue"])
        .env("GIT_EDITOR", "true")
        .output()
        .map_err(AppError::io)?;

    let state = rebase_state_from_repo(folder);
    if !output.status.success() && !state.conflicted {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::git(git_error_message("rebase --continue", &stdout, &stderr, output.status)));
    }
    Ok(state)
}

#[tauri::command]
pub async fn continue_git_rebase(folder: String) -> Result<RebaseState, AppError> {
    tauri::async_runtime::spawn_blocking(move || continue_git_rebase_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

// Leaves the rebase abortable rather than force-resolving anything, mirroring
// `abort_git_merge_blocking` — restores HEAD/the branch ref to exactly where
// they pointed before the rebase started (git's own guarantee, tracked in
// `<gitdir>/rebase-merge/orig-head`, not the unrelated `ORIG_HEAD` ref).
fn abort_git_rebase_blocking(folder: &str) -> Result<(), AppError> {
    run_local_git(folder, "rebase --abort", &["rebase", "--abort"])
}

#[tauri::command]
pub async fn abort_git_rebase(folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || abort_git_rebase_blocking(&folder))
        .await
        .map_err(AppError::io)?
}

// ---------------------------------------------------------------------------
// Remote (SSH text channel — scripted `git rebase -i` equivalent)
// ---------------------------------------------------------------------------

fn build_remote_rebase_log_command(folder: &str, base: &str) -> String {
    format!(
        "git -C {f} log --reverse --date=iso-strict --pretty=format:%H{sep}%an{sep}%ad{sep}%s%x1e {b}..HEAD",
        f = remote_path_arg(folder),
        sep = GIT_LOG_FIELD_SEP,
        b = shell_quote(base),
    )
}

fn list_remote_git_rebase_commits_inner(host: &str, folder: &str, base: &str) -> Result<Vec<CommitLogEntry>, AppError> {
    reject_option_like_base(base)?;
    if remote_has_merge_commits(host, folder, base)? {
        return Err(merge_commit_error());
    }
    let output = ssh_exec(host, &build_remote_rebase_log_command(folder, base)).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(parse_commit_log_records(&String::from_utf8_lossy(&output.stdout)))
}

#[tauri::command]
pub async fn list_remote_git_rebase_commits(host: String, folder: String, base: String) -> Result<Vec<CommitLogEntry>, AppError> {
    tauri::async_runtime::spawn_blocking(move || list_remote_git_rebase_commits_inner(&host, &folder, &base))
        .await
        .map_err(AppError::io)?
}

/// One combined round trip: line 1 is `in_progress`/`idle` (does
/// `<gitdir>/rebase-merge` or `rebase-apply` exist), line 2 is
/// `conflicted`/`clean` (does `git ls-files -u` report any unmerged path) —
/// the same on-disk state `rebase_state_from_repo` reads locally via git2,
/// read here through the SSH text channel instead.
///
/// `--absolute-git-dir` (not `--git-path`, which prints a path relative to
/// wherever git resolved its worktree from — NOT the SSH session's login
/// shell cwd the `[ -d ... ]` test below actually runs in) is load-bearing:
/// a plain `--git-path rebase-merge` prints `.git/rebase-merge`, and testing
/// that in the shell's own (unrelated) cwd made `in_progress` false for
/// every remote repo not located at the login shell's home directory —
/// verified empirically against a real remote-shaped checkout.
// `|| exit 1` on the git-dir resolution (and no longer swallowing its
// stderr) is load-bearing: without it, a failed `rev-parse` (not a repo,
// permissions, a transient FS error) leaves `$g` empty, the `[ -d ]` tests
// both false, and the compound command's own exit status is still 0 (the
// last `if`) — so the SSH call as a whole would report success with
// `idle`/`clean`, exactly the "safe to Apply" state a git-level failure
// must never be mistaken for.
fn remote_rebase_state_command(folder: &str) -> String {
    let f = remote_path_arg(folder);
    format!(
        "g=$(git -C {f} rev-parse --absolute-git-dir) || exit 1; \
         if [ -d \"$g/rebase-merge\" ] || [ -d \"$g/rebase-apply\" ]; then echo in_progress; else echo idle; fi; \
         if [ -n \"$(git -C {f} ls-files -u)\" ]; then echo conflicted; else echo clean; fi"
    )
}

fn parse_remote_rebase_state(text: &str) -> RebaseState {
    let mut lines = text.lines();
    let in_progress = lines.next().map(|l| l.trim() == "in_progress").unwrap_or(false);
    let conflicted = lines.next().map(|l| l.trim() == "conflicted").unwrap_or(false);
    RebaseState { in_progress, conflicted }
}

// Propagates a connection/command failure as an error rather than folding it
// into `RebaseState::default()` (idle, not conflicted) — that default is the
// one state that unlocks the "Apply" button, so a transient SSH failure must
// never be silently reported as "safe to start a new rebase".
fn remote_git_rebase_state_inner(host: &str, folder: &str) -> Result<RebaseState, AppError> {
    let output = ssh_exec(host, &remote_rebase_state_command(folder)).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(parse_remote_rebase_state(&String::from_utf8_lossy(&output.stdout)))
}

#[tauri::command]
pub async fn remote_git_rebase_state(host: String, folder: String) -> Result<RebaseState, AppError> {
    tauri::async_runtime::spawn_blocking(move || remote_git_rebase_state_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

// `--untracked-files=no`, mirroring the local `dirty_working_tree`'s
// `include_untracked(false)`: `git rebase` never touches untracked files, so
// they shouldn't block starting one.
fn remote_working_tree_dirty(host: &str, folder: &str) -> Result<bool, AppError> {
    let cmd = format!("git -C {} status --porcelain --untracked-files=no", remote_path_arg(folder));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(!String::from_utf8_lossy(&output.stdout).trim().is_empty())
}

/// Rejects a range containing a merge commit, mirroring
/// `list_git_rebase_commits_blocking`'s local check — `git rev-list --merges`
/// lists only merge commits in the range, so any output means reject.
fn remote_has_merge_commits(host: &str, folder: &str, base: &str) -> Result<bool, AppError> {
    let cmd = format!("git -C {} rev-list --merges {}..HEAD", remote_path_arg(folder), shell_quote(base));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(!String::from_utf8_lossy(&output.stdout).trim().is_empty())
}

fn remote_temp_path() -> String {
    format!(
        "/tmp/atelier-rebase-todo-{}-{:?}",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()
    )
}

fn write_remote_file(host: &str, path: &str, content: &str) -> Result<(), AppError> {
    let cmd = format!("cat > {}", shell_quote(path));
    let mut child =
        ssh_exec(host, &cmd).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(AppError::io)?;
    // Always reap the child (never leave it a zombie), even when the write
    // itself fails (e.g. the remote `cat` already died — a full /tmp, no
    // write permission) — and prefer its stderr, the actual reason, over the
    // generic broken-pipe `io::Error` a failed `write_all` reports.
    let write_result = child.stdin.take().unwrap().write_all(content.as_bytes());
    let out = child.wait_with_output().map_err(AppError::io)?;
    if let Err(write_err) = write_result {
        let stderr = String::from_utf8_lossy(&out.stderr);
        if !stderr.trim().is_empty() {
            return Err(AppError::ssh(stderr.trim().to_string()));
        }
        return Err(AppError::io(write_err));
    }
    check_ssh_output(&out).map_err(AppError::ssh)?;
    Ok(())
}

fn remove_remote_file_best_effort(host: &str, path: &str) {
    let _ = ssh_exec(host, &format!("rm -f {}", shell_quote(path))).output();
}

/// `cp <todo>` — appended by git with the actual todo-file path as its final
/// argument — is the Unix counterpart of `run_local_rebase_i`'s Windows
/// PowerShell script: both just overwrite git's generated todo with ours.
fn build_remote_rebase_apply_command(folder: &str, base: &str, todo_path: &str) -> String {
    format!(
        "GIT_EDITOR=true GIT_SEQUENCE_EDITOR={seq} git -C {f} rebase -i {b}",
        seq = shell_quote(&format!("cp {}", shell_quote(todo_path))),
        f = remote_path_arg(folder),
        b = shell_quote(base),
    )
}

fn apply_remote_git_rebase_inner(host: &str, folder: &str, base: &str, plan: Vec<RebasePlanStep>) -> Result<RebaseState, AppError> {
    if remote_git_rebase_state_inner(host, folder)?.in_progress {
        return Err(AppError::new("rebase_in_progress", "A rebase is already in progress — continue or abort it first."));
    }
    if remote_working_tree_dirty(host, folder)? {
        return Err(AppError::new("dirty_working_tree", "Commit or stash your changes before starting a rebase."));
    }

    // `list_remote_git_rebase_commits_inner` already rejects a merge-commit
    // range (and `base` starting with `-`) — no need to duplicate that check
    // here just to run it twice.
    let candidates = list_remote_git_rebase_commits_inner(host, folder, base)?;
    validate_plan(&candidates, &plan)?;

    let todo = build_rebase_todo(&candidates, &plan);
    let todo_path = remote_temp_path();
    write_remote_file(host, &todo_path, &todo)?;

    let output = ssh_exec(host, &build_remote_rebase_apply_command(folder, base, &todo_path)).output();
    remove_remote_file_best_effort(host, &todo_path);
    let output = output.map_err(AppError::io)?;

    let state = remote_git_rebase_state_inner(host, folder)?;
    if !output.status.success() && !state.conflicted {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::ssh(git_error_message("rebase", &stdout, &stderr, output.status)));
    }
    Ok(state)
}

#[tauri::command]
pub async fn apply_remote_git_rebase(
    host: String,
    folder: String,
    base: String,
    plan: Vec<RebasePlanStep>,
) -> Result<RebaseState, AppError> {
    tauri::async_runtime::spawn_blocking(move || apply_remote_git_rebase_inner(&host, &folder, &base, plan))
        .await
        .map_err(AppError::io)?
}

fn continue_remote_git_rebase_inner(host: &str, folder: &str) -> Result<RebaseState, AppError> {
    let existing = remote_git_rebase_state_inner(host, folder)?;
    if !existing.in_progress {
        return Err(AppError::new("no_rebase_in_progress", "No rebase is in progress."));
    }
    if existing.conflicted {
        return Err(AppError::new("unresolved_conflicts", "Resolve the remaining conflicts before continuing."));
    }

    let cmd = format!("GIT_EDITOR=true git -C {} rebase --continue", remote_path_arg(folder));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;

    let state = remote_git_rebase_state_inner(host, folder)?;
    if !output.status.success() && !state.conflicted {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::ssh(git_error_message("rebase --continue", &stdout, &stderr, output.status)));
    }
    Ok(state)
}

#[tauri::command]
pub async fn continue_remote_git_rebase(host: String, folder: String) -> Result<RebaseState, AppError> {
    tauri::async_runtime::spawn_blocking(move || continue_remote_git_rebase_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

fn abort_remote_git_rebase_inner(host: &str, folder: &str) -> Result<(), AppError> {
    let cmd = format!("git -C {} rebase --abort", remote_path_arg(folder));
    let output = ssh_exec(host, &cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)
}

#[tauri::command]
pub async fn abort_remote_git_rebase(host: String, folder: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || abort_remote_git_rebase_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_repo_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atelier-rebase-test-{}-{}-{:?}",
            tag,
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn commit_file(repo: &git2::Repository, dir: &Path, name: &str, content: &str, message: &str) -> git2::Oid {
        std::fs::write(dir.join(name), content).unwrap();
        let sig = git2::Signature::now("Test", "test@example.com").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new(name)).unwrap();
        let tree_id = index.write_tree().unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
        let parents: Vec<&git2::Commit> = parent.iter().collect();
        repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &parents).unwrap()
    }

    fn commit(hash: &str, message: &str) -> CommitLogEntry {
        CommitLogEntry { hash: hash.to_string(), author: "Test".to_string(), date: "2024-01-01T00:00:00Z".to_string(), message: message.to_string() }
    }

    fn cli_available() -> bool {
        std::process::Command::new("git").arg("--version").output().map(|o| o.status.success()).unwrap_or(false)
    }

    #[test]
    fn todo_verb_maps_every_action() {
        assert_eq!(RebaseAction::Pick.todo_verb(), "pick");
        assert_eq!(RebaseAction::Squash.todo_verb(), "squash");
        assert_eq!(RebaseAction::Fixup.todo_verb(), "fixup");
        assert_eq!(RebaseAction::Drop.todo_verb(), "drop");
    }

    #[test]
    fn build_rebase_todo_reorders_and_looks_up_messages() {
        let candidates = vec![commit("aaa", "first"), commit("bbb", "second")];
        let plan = vec![
            RebasePlanStep { hash: "bbb".into(), action: RebaseAction::Pick },
            RebasePlanStep { hash: "aaa".into(), action: RebaseAction::Squash },
        ];
        let todo = build_rebase_todo(&candidates, &plan);
        assert_eq!(todo, "pick bbb second\nsquash aaa first\n");
    }

    #[test]
    fn build_rebase_todo_writes_drop_lines() {
        let candidates = vec![commit("aaa", "first")];
        let plan = vec![RebasePlanStep { hash: "aaa".into(), action: RebaseAction::Drop }];
        assert_eq!(build_rebase_todo(&candidates, &plan), "drop aaa first\n");
    }

    #[test]
    fn validate_plan_accepts_a_matching_reorder_squash_drop_plan() {
        let candidates = vec![commit("a", "1"), commit("b", "2"), commit("c", "3")];
        let plan = vec![
            RebasePlanStep { hash: "b".into(), action: RebaseAction::Pick },
            RebasePlanStep { hash: "a".into(), action: RebaseAction::Squash },
            RebasePlanStep { hash: "c".into(), action: RebaseAction::Drop },
        ];
        assert!(validate_plan(&candidates, &plan).is_ok());
    }

    #[test]
    fn validate_plan_rejects_a_plan_missing_a_candidate() {
        let candidates = vec![commit("a", "1"), commit("b", "2")];
        let plan = vec![RebasePlanStep { hash: "a".into(), action: RebaseAction::Pick }];
        let err = validate_plan(&candidates, &plan).unwrap_err();
        assert_eq!(err.code, "parse_error");
    }

    #[test]
    fn validate_plan_rejects_a_plan_with_an_unknown_hash() {
        let candidates = vec![commit("a", "1")];
        let plan = vec![RebasePlanStep { hash: "zzz".into(), action: RebaseAction::Pick }];
        assert!(validate_plan(&candidates, &plan).is_err());
    }

    #[test]
    fn validate_plan_rejects_a_duplicated_hash() {
        let candidates = vec![commit("a", "1"), commit("b", "2")];
        let plan = vec![
            RebasePlanStep { hash: "a".into(), action: RebaseAction::Pick },
            RebasePlanStep { hash: "a".into(), action: RebaseAction::Squash },
        ];
        let err = validate_plan(&candidates, &plan).unwrap_err();
        assert_eq!(err.code, "parse_error");
    }

    #[test]
    fn validate_plan_rejects_a_leading_squash_with_nothing_to_combine_into() {
        let candidates = vec![commit("a", "1")];
        let plan = vec![RebasePlanStep { hash: "a".into(), action: RebaseAction::Squash }];
        assert!(validate_plan(&candidates, &plan).is_err());
    }

    #[test]
    fn validate_plan_allows_a_squash_after_a_dropped_leading_commit_if_a_pick_precedes_it() {
        let candidates = vec![commit("a", "1"), commit("b", "2"), commit("c", "3")];
        let plan = vec![
            RebasePlanStep { hash: "a".into(), action: RebaseAction::Drop },
            RebasePlanStep { hash: "b".into(), action: RebaseAction::Pick },
            RebasePlanStep { hash: "c".into(), action: RebaseAction::Squash },
        ];
        assert!(validate_plan(&candidates, &plan).is_ok());
    }

    #[test]
    fn validate_plan_rejects_a_squash_right_after_a_dropped_leading_commit() {
        let candidates = vec![commit("a", "1"), commit("b", "2")];
        let plan = vec![
            RebasePlanStep { hash: "a".into(), action: RebaseAction::Drop },
            RebasePlanStep { hash: "b".into(), action: RebaseAction::Squash },
        ];
        assert!(validate_plan(&candidates, &plan).is_err());
    }

    #[test]
    fn validate_plan_rejects_dropping_every_commit() {
        let candidates = vec![commit("a", "1")];
        let plan = vec![RebasePlanStep { hash: "a".into(), action: RebaseAction::Drop }];
        assert!(validate_plan(&candidates, &plan).is_err());
    }

    #[test]
    fn reject_option_like_base_rejects_a_leading_dash() {
        assert!(reject_option_like_base("-exec=x").is_err());
        assert!(reject_option_like_base("--exec=x").is_err());
    }

    #[test]
    fn reject_option_like_base_accepts_ordinary_refs() {
        assert!(reject_option_like_base("origin/main").is_ok());
        assert!(reject_option_like_base("HEAD~3").is_ok());
    }

    #[test]
    fn list_git_rebase_commits_blocking_rejects_an_option_like_base() {
        let dir = test_repo_dir("list-rejects-option-base");
        let repo = git2::Repository::init(&dir).unwrap();
        commit_file(&repo, &dir, "f.txt", "a\n", "base");
        let err = list_git_rebase_commits_blocking(dir.to_str().unwrap(), "--exec=touch x").unwrap_err();
        assert_eq!(err.code, "parse_error");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn parse_remote_rebase_state_reads_both_lines() {
        assert_eq!(parse_remote_rebase_state("in_progress\nconflicted\n"), RebaseState { in_progress: true, conflicted: true });
        assert_eq!(parse_remote_rebase_state("idle\nclean\n"), RebaseState { in_progress: false, conflicted: false });
        assert_eq!(parse_remote_rebase_state("in_progress\nclean\n"), RebaseState { in_progress: true, conflicted: false });
    }

    #[test]
    fn parse_remote_rebase_state_defaults_on_empty_output() {
        assert_eq!(parse_remote_rebase_state(""), RebaseState::default());
    }

    #[test]
    fn build_remote_rebase_log_command_quotes_the_base_ref() {
        let cmd = build_remote_rebase_log_command("/srv/app", "origin/main");
        assert!(cmd.contains("'origin/main'..HEAD"), "{cmd}");
        assert!(cmd.contains("--reverse"));
    }

    #[test]
    fn remote_rebase_state_command_checks_both_rebase_directories_and_conflicts() {
        let cmd = remote_rebase_state_command("/srv/app");
        assert!(cmd.contains("rebase-merge"));
        assert!(cmd.contains("rebase-apply"));
        assert!(cmd.contains("ls-files -u"));
        // Must resolve the git-dir absolutely — a bare `--git-path` prints a
        // path relative to wherever git resolved it from, which the `[ -d ]`
        // test (run in the ssh session's own cwd) would then check in the
        // wrong place entirely (verified empirically — see the doc comment).
        assert!(cmd.contains("--absolute-git-dir"));
        // A failed git-dir resolution must fail the whole command (exit
        // non-zero) instead of leaving `$g` empty and letting the later
        // `[ -d ]` checks (both false) report a false "idle" — the state
        // that unlocks starting a new rebase over a genuinely broken repo.
        assert!(cmd.contains("|| exit 1"), "{cmd}");
        assert!(!cmd.contains("2>/dev/null"), "must not swallow the real failure reason: {cmd}");
    }

    #[test]
    fn build_remote_rebase_apply_command_wires_the_sequence_editor_and_base() {
        let cmd = build_remote_rebase_apply_command("/srv/app", "origin/main", "/tmp/todo-1");
        assert!(cmd.contains("GIT_SEQUENCE_EDITOR="));
        assert!(cmd.contains("cp"));
        assert!(cmd.contains("/tmp/todo-1"));
        assert!(cmd.contains("GIT_EDITOR=true"));
        assert!(cmd.contains("rebase -i 'origin/main'"));
    }

    #[test]
    fn build_remote_rebase_apply_command_quotes_a_todo_path_with_a_space() {
        // The todo path is Atelier's own generated temp path (never
        // attacker-controlled), but it must still round-trip correctly
        // through the double layer of shell quoting if the OS temp dir ever
        // contains a space.
        let cmd = build_remote_rebase_apply_command("/srv/app", "origin/main", "/tmp/has space/todo-1");
        assert!(cmd.contains("has space"), "{cmd}");
    }

    #[cfg(windows)]
    #[test]
    fn write_seq_editor_script_writes_the_expected_powershell_content() {
        let path = write_seq_editor_script().unwrap();
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("Copy-Item"));
        assert!(content.contains("ATELIER_REBASE_TODO_SRC"));
        // Must fail loudly on a failed copy rather than exiting 0 (see the
        // doc comment on SEQ_EDITOR_PS1).
        assert!(content.contains("ErrorActionPreference"));
        assert!(content.contains("exit 1"));
        std::fs::remove_file(&path).ok();
    }

    #[cfg(windows)]
    #[test]
    fn write_seq_editor_script_writes_a_distinct_path_per_call() {
        let a = write_seq_editor_script().unwrap();
        let b = write_seq_editor_script().unwrap();
        assert_ne!(a, b, "a shared path is a race between concurrent rebases");
        std::fs::remove_file(&a).ok();
        std::fs::remove_file(&b).ok();
    }

    // ------------------------------------------------------------------
    // Real subprocess integration tests — the highest-risk part of this
    // ticket (the scripted `git rebase -i` flow) is exercised end to end
    // against a real temp repo, not just its string-building helpers.
    // ------------------------------------------------------------------

    fn history_hashes(dir: &Path) -> Vec<String> {
        let repo = git2::Repository::discover(dir).unwrap();
        let mut walk = repo.revwalk().unwrap();
        walk.push_head().unwrap();
        walk.map(|oid| oid.unwrap().to_string()).collect()
    }

    #[test]
    fn list_git_rebase_commits_blocking_returns_oldest_first_excluding_base() {
        let dir = test_repo_dir("list");
        let repo = git2::Repository::init(&dir).unwrap();
        let base = commit_file(&repo, &dir, "f.txt", "base\n", "base");
        commit_file(&repo, &dir, "f.txt", "base\nc1\n", "c1");
        commit_file(&repo, &dir, "f.txt", "base\nc1\nc2\n", "c2");

        let entries = list_git_rebase_commits_blocking(dir.to_str().unwrap(), &base.to_string()).unwrap();
        assert_eq!(entries.iter().map(|e| e.message.as_str()).collect::<Vec<_>>(), vec!["c1", "c2"]);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_git_rebase_blocking_reorders_and_drops_commits() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("apply-reorder-drop");
        let repo = git2::Repository::init(&dir).unwrap();
        let base = commit_file(&repo, &dir, "a.txt", "a\n", "base");
        let c1 = commit_file(&repo, &dir, "b.txt", "b\n", "c1");
        commit_file(&repo, &dir, "c.txt", "c\n", "c2 (dropped)");
        let c3 = commit_file(&repo, &dir, "d.txt", "d\n", "c3");

        let folder = dir.to_str().unwrap();
        // validate_plan requires an exact-set match against candidates, so c2
        // is included as an explicit drop rather than omitted from the plan.
        let candidates = list_git_rebase_commits_blocking(folder, &base.to_string()).unwrap();
        let c2_hash = candidates.iter().find(|c| c.message.starts_with("c2")).unwrap().hash.clone();
        let plan = vec![
            RebasePlanStep { hash: c3.to_string(), action: RebaseAction::Pick },
            RebasePlanStep { hash: c2_hash, action: RebaseAction::Drop },
            RebasePlanStep { hash: c1.to_string(), action: RebaseAction::Pick },
        ];

        let state = apply_git_rebase_blocking(folder, &base.to_string(), plan).unwrap();
        assert!(!state.in_progress, "a clean reorder/drop should complete without pausing");

        let messages: Vec<String> = {
            let repo = git2::Repository::discover(&dir).unwrap();
            let mut walk = repo.revwalk().unwrap();
            walk.push_head().unwrap();
            walk.map(|oid| repo.find_commit(oid.unwrap()).unwrap().summary().unwrap().to_string()).collect()
        };
        // Newest-first: c1 replayed last (plan order), c2 dropped entirely.
        assert_eq!(messages, vec!["c1", "c3", "base"]);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_git_rebase_blocking_squashes_and_fixups() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("apply-squash-fixup");
        let repo = git2::Repository::init(&dir).unwrap();
        let base = commit_file(&repo, &dir, "a.txt", "a\n", "base");
        let c1 = commit_file(&repo, &dir, "b.txt", "b\n", "c1");
        let c2 = commit_file(&repo, &dir, "c.txt", "c\n", "c2");
        let c3 = commit_file(&repo, &dir, "d.txt", "d\n", "c3");

        let folder = dir.to_str().unwrap();
        let plan = vec![
            RebasePlanStep { hash: c1.to_string(), action: RebaseAction::Pick },
            RebasePlanStep { hash: c2.to_string(), action: RebaseAction::Squash },
            RebasePlanStep { hash: c3.to_string(), action: RebaseAction::Fixup },
        ];
        let state = apply_git_rebase_blocking(folder, &base.to_string(), plan).unwrap();
        assert!(!state.in_progress);

        let repo = git2::Repository::discover(&dir).unwrap();
        let mut walk = repo.revwalk().unwrap();
        walk.push_head().unwrap();
        let commits: Vec<git2::Commit> = walk.map(|oid| repo.find_commit(oid.unwrap()).unwrap()).collect();
        // base + one combined commit only.
        assert_eq!(commits.len(), 2);
        let combined_message = commits[0].message().unwrap_or_default();
        assert!(combined_message.contains("c1"), "{combined_message}");
        assert!(combined_message.contains("c2"), "{combined_message}");
        assert!(!combined_message.contains("c3"), "fixup should discard its own message: {combined_message}");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_git_rebase_blocking_pauses_on_conflict_and_state_reflects_it() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("apply-conflict");
        let repo = git2::Repository::init(&dir).unwrap();
        let base = commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let c1 = commit_file(&repo, &dir, "f.txt", "line1\nline2-c1\n", "c1");
        let c2 = commit_file(&repo, &dir, "f.txt", "line1\nline2-c2\n", "c2");

        let folder = dir.to_str().unwrap();
        // Reordering c2 before c1 makes both touch the same line — conflict.
        let plan =
            vec![RebasePlanStep { hash: c2.to_string(), action: RebaseAction::Pick }, RebasePlanStep { hash: c1.to_string(), action: RebaseAction::Pick }];
        let state = apply_git_rebase_blocking(folder, &base.to_string(), plan).unwrap();
        assert!(state.in_progress, "a conflicting reorder should pause mid-rebase");
        assert!(state.conflicted);

        // A fresh Repository::discover call (simulating a new Atelier process
        // after a restart) must see the same state purely from disk.
        let resumed = git_rebase_state_blocking(folder);
        assert_eq!(resumed, state);

        abort_git_rebase_blocking(folder).unwrap();
        let after_abort = git_rebase_state_blocking(folder);
        assert!(!after_abort.in_progress);
        assert!(!after_abort.conflicted);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn abort_git_rebase_blocking_restores_the_pre_rebase_head() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("abort-restores-head");
        let repo = git2::Repository::init(&dir).unwrap();
        let base = commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let c1 = commit_file(&repo, &dir, "f.txt", "line1\nline2-c1\n", "c1");
        let c2 = commit_file(&repo, &dir, "f.txt", "line1\nline2-c2\n", "c2");
        let before = history_hashes(&dir);

        let folder = dir.to_str().unwrap();
        let plan =
            vec![RebasePlanStep { hash: c2.to_string(), action: RebaseAction::Pick }, RebasePlanStep { hash: c1.to_string(), action: RebaseAction::Pick }];
        let state = apply_git_rebase_blocking(folder, &base.to_string(), plan).unwrap();
        assert!(state.in_progress);

        abort_git_rebase_blocking(folder).unwrap();

        let after = history_hashes(&dir);
        assert_eq!(before, after, "abort must restore the exact pre-rebase history");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn continue_git_rebase_blocking_resumes_after_a_resolved_conflict() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("continue-resumes");
        let repo = git2::Repository::init(&dir).unwrap();
        let base = commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let c1 = commit_file(&repo, &dir, "f.txt", "line1\nline2-c1\n", "c1");
        let c2 = commit_file(&repo, &dir, "f.txt", "line1\nline2-c2\n", "c2");

        let folder = dir.to_str().unwrap();
        let plan =
            vec![RebasePlanStep { hash: c2.to_string(), action: RebaseAction::Pick }, RebasePlanStep { hash: c1.to_string(), action: RebaseAction::Pick }];
        let mut state = apply_git_rebase_blocking(folder, &base.to_string(), plan).unwrap();
        assert!(state.conflicted);

        // Resolve whichever conflict is currently paused the same way the
        // shared ConflictResolutionPanel does (write resolved content, stage
        // it via the git2 index) and continue — repeated since reordering
        // c1/c2 (each diffed against its original, now-different, parent)
        // can legitimately conflict at more than one step in sequence.
        let mut iterations = 0;
        while state.in_progress {
            iterations += 1;
            assert!(iterations <= 5, "did not converge after resolving conflicts repeatedly");
            std::fs::write(dir.join("f.txt"), "line1\nresolved\n").unwrap();
            {
                let repo = git2::Repository::discover(&dir).unwrap();
                let mut index = repo.index().unwrap();
                index.add_path(Path::new("f.txt")).unwrap();
                index.write().unwrap();
            }
            state = continue_git_rebase_blocking(folder).unwrap();
        }
        assert!(!state.in_progress, "resolving every conflict should let the rebase finish");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn continue_git_rebase_blocking_errors_when_conflicts_remain_unresolved() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("continue-unresolved");
        let repo = git2::Repository::init(&dir).unwrap();
        let base = commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let c1 = commit_file(&repo, &dir, "f.txt", "line1\nline2-c1\n", "c1");
        let c2 = commit_file(&repo, &dir, "f.txt", "line1\nline2-c2\n", "c2");

        let folder = dir.to_str().unwrap();
        let plan =
            vec![RebasePlanStep { hash: c2.to_string(), action: RebaseAction::Pick }, RebasePlanStep { hash: c1.to_string(), action: RebaseAction::Pick }];
        apply_git_rebase_blocking(folder, &base.to_string(), plan).unwrap();

        let err = continue_git_rebase_blocking(folder).unwrap_err();
        assert_eq!(err.code, "unresolved_conflicts");

        abort_git_rebase_blocking(folder).ok();
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_git_rebase_blocking_rejects_starting_a_second_rebase_while_one_is_in_progress() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("apply-guards-in-progress");
        let repo = git2::Repository::init(&dir).unwrap();
        let base = commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let c1 = commit_file(&repo, &dir, "f.txt", "line1\nline2-c1\n", "c1");
        let c2 = commit_file(&repo, &dir, "f.txt", "line1\nline2-c2\n", "c2");

        let folder = dir.to_str().unwrap();
        let plan =
            vec![RebasePlanStep { hash: c2.to_string(), action: RebaseAction::Pick }, RebasePlanStep { hash: c1.to_string(), action: RebaseAction::Pick }];
        apply_git_rebase_blocking(folder, &base.to_string(), plan.clone()).unwrap();

        let err = apply_git_rebase_blocking(folder, &base.to_string(), plan).unwrap_err();
        assert_eq!(err.code, "rebase_in_progress");

        abort_git_rebase_blocking(folder).ok();
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_git_rebase_blocking_rejects_a_dirty_working_tree() {
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("apply-guards-dirty");
        let repo = git2::Repository::init(&dir).unwrap();
        let base = commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let c1 = commit_file(&repo, &dir, "f.txt", "line1\nline2\n", "c1");
        // A tracked, uncommitted modification — the case `git rebase` is
        // genuinely blocked by.
        std::fs::write(dir.join("f.txt"), "line1\nline2\nuncommitted\n").unwrap();

        let folder = dir.to_str().unwrap();
        let plan = vec![RebasePlanStep { hash: c1.to_string(), action: RebaseAction::Pick }];
        let err = apply_git_rebase_blocking(folder, &base.to_string(), plan).unwrap_err();
        assert_eq!(err.code, "dirty_working_tree");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_git_rebase_blocking_allows_an_untracked_file_present() {
        // Untracked files are never in a rebase's way — blocking on one
        // would send the user to "commit or stash" for a file that isn't
        // actually part of the operation.
        if !cli_available() {
            return;
        }
        let dir = test_repo_dir("apply-allows-untracked");
        let repo = git2::Repository::init(&dir).unwrap();
        let base = commit_file(&repo, &dir, "f.txt", "line1\n", "base");
        let c1 = commit_file(&repo, &dir, "f.txt", "line1\nline2\n", "c1");
        std::fs::write(dir.join("scratch.txt"), "untracked\n").unwrap();

        let folder = dir.to_str().unwrap();
        let plan = vec![RebasePlanStep { hash: c1.to_string(), action: RebaseAction::Pick }];
        let state = apply_git_rebase_blocking(folder, &base.to_string(), plan).unwrap();
        assert!(!state.in_progress);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn list_git_rebase_commits_blocking_rejects_a_range_containing_a_merge_commit() {
        let dir = test_repo_dir("list-rejects-merge");
        let repo = git2::Repository::init(&dir).unwrap();
        let sig = git2::Signature::now("Test", "test@example.com").unwrap();
        let base = commit_file(&repo, &dir, "f.txt", "base\n", "base");
        let main_branch = repo.head().unwrap().name().unwrap().to_string();

        repo.branch("side", &repo.find_commit(base).unwrap(), false).unwrap();
        repo.set_head("refs/heads/side").unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        let side_commit = commit_file(&repo, &dir, "side.txt", "side\n", "on-side");

        repo.set_head(&main_branch).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        commit_file(&repo, &dir, "main.txt", "main\n", "on-main");

        // Clean merge (different files touched on each side — no conflict).
        let annotated = repo.find_annotated_commit(side_commit).unwrap();
        repo.merge(&[&annotated], None, None).unwrap();
        let mut index = repo.index().unwrap();
        let tree_id = index.write_tree().unwrap();
        let parent1 = repo.head().unwrap().peel_to_commit().unwrap();
        let parent2 = repo.find_commit(side_commit).unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "merge side", &repo.find_tree(tree_id).unwrap(), &[&parent1, &parent2]).unwrap();

        let err = list_git_rebase_commits_blocking(dir.to_str().unwrap(), &base.to_string()).unwrap_err();
        assert_eq!(err.code, "parse_error");
        assert!(err.message.contains("merge commit"), "{}", err.message);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn git_rebase_state_blocking_reports_idle_for_a_clean_repo() {
        let dir = test_repo_dir("state-idle");
        let repo = git2::Repository::init(&dir).unwrap();
        commit_file(&repo, &dir, "f.txt", "a\n", "base");
        assert_eq!(git_rebase_state_blocking(dir.to_str().unwrap()), RebaseState::default());
        std::fs::remove_dir_all(&dir).ok();
    }

    // ------------------------------------------------------------------
    // Remote (SSH) — no live remote host is available in this environment,
    // so these exercise the real functions (not just their command-string
    // builders) against an unreachable host, matching the established
    // convention elsewhere in this codebase (workspace_tools.rs,
    // conflict_resolution.rs): confirms each function actually attempts the
    // ssh round trip and propagates the failure as an `Err` rather than
    // panicking or silently mapping it to a "safe" default.
    // ------------------------------------------------------------------

    const UNREACHABLE_HOST: &str = "nonexistent-host-for-test";

    #[test]
    fn list_remote_git_rebase_commits_inner_returns_err_for_unreachable_host() {
        assert!(list_remote_git_rebase_commits_inner(UNREACHABLE_HOST, "/tmp", "origin/main").is_err());
    }

    #[test]
    fn remote_git_rebase_state_inner_returns_err_for_unreachable_host() {
        assert!(remote_git_rebase_state_inner(UNREACHABLE_HOST, "/tmp").is_err());
    }

    #[test]
    fn remote_working_tree_dirty_returns_err_for_unreachable_host() {
        assert!(remote_working_tree_dirty(UNREACHABLE_HOST, "/tmp").is_err());
    }

    #[test]
    fn remote_has_merge_commits_returns_err_for_unreachable_host() {
        assert!(remote_has_merge_commits(UNREACHABLE_HOST, "/tmp", "origin/main").is_err());
    }

    #[test]
    fn write_remote_file_returns_err_for_unreachable_host() {
        assert!(write_remote_file(UNREACHABLE_HOST, "/tmp/x", "content").is_err());
    }

    #[test]
    fn apply_remote_git_rebase_inner_returns_err_for_unreachable_host() {
        let plan = vec![RebasePlanStep { hash: "aaa".into(), action: RebaseAction::Pick }];
        let err = apply_remote_git_rebase_inner(UNREACHABLE_HOST, "/tmp", "origin/main", plan).unwrap_err();
        // Must be the ssh failure propagating from the state pre-flight
        // check, not the `rebase_in_progress`/`dirty_working_tree` guards
        // misreading an unknown state as "safe" and pressing on regardless.
        assert_ne!(err.code, "rebase_in_progress");
        assert_ne!(err.code, "dirty_working_tree");
    }

    #[test]
    fn continue_remote_git_rebase_inner_returns_err_for_unreachable_host() {
        let err = continue_remote_git_rebase_inner(UNREACHABLE_HOST, "/tmp").unwrap_err();
        assert_ne!(err.code, "no_rebase_in_progress");
    }

    #[test]
    fn abort_remote_git_rebase_inner_returns_err_for_unreachable_host() {
        assert!(abort_remote_git_rebase_inner(UNREACHABLE_HOST, "/tmp").is_err());
    }
}
