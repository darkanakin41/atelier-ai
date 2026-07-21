# Diff Review Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "diff" tab to `WorkspacePanel`'s right-drawer that shows uncommitted working-tree changes (vs HEAD/index) for the focused pane's folder, as a read-only reviewer — file list on the left, per-file hunk view (unified or split) on the right.

**Architecture:** Two new Tauri commands mirror the existing `read_git_status`/`read_remote_git_status` pair in `commands/workspace_tools.rs`: `read_git_diff` runs in-process via `git2::Repository::diff_index_to_workdir` (local, avoids the Windows console-flash issue subprocess `git` has), `read_remote_git_diff` shells `git diff` over SSH and parses unified-diff text with a new `parse_git_diff_text` function. Both produce the same `FileDiff { path, status, hunks: Vec<DiffHunk> }` shape over IPC, so the frontend never parses diff syntax — it only renders pre-structured `DiffHunk`/`DiffLine` data via a new `DiffPanel` organism (`DiffFileListItem` + `DiffHunkView` molecules).

**Tech Stack:** Rust (`git2` 0.20, already a dependency with `default-features = false`), `tauri::async_runtime::spawn_blocking`, `serde` with `rename_all = "camelCase"`; React 19 + TypeScript, `@tauri-apps/api/core` `invoke`, Vitest + `@testing-library/react`.

## Global Constraints

- Every new module must ship with unit tests (project CLAUDE.md, "Testing" section) — Rust structs/parsers get inline `#[cfg(test)] mod tests`, TS components get `<Component>.test.tsx` via Vitest.
- One React component per `.tsx` file (project CLAUDE.md, "UI: one component per file").
- Atomic Design placement: `DiffFileListItem`/`DiffHunkView` are molecules (small compositions of atoms), `DiffPanel` is an organism (self-contained block with its own state).
- New Tauri commands go in the relevant existing module (`commands/workspace_tools.rs`) and are registered via `tauri::generate_handler![...]` in `lib.rs`.
- No comments except where the *why* is non-obvious; no speculative error handling.
- No accept/reject or staging controls — purely a viewer (spec's non-goals).
- No merge-base/upstream diffing in v1 — working tree vs HEAD/index only.
- No new npm dependency — hunks arrive pre-computed from git2 (or the remote text parser); the frontend only renders already-structured `DiffHunk[]`.
- Rust test command: `cargo test` run from `apps/desktop/src-tauri/`.
- TS test command: `pnpm --filter @atelier/desktop test <path>` (Vitest).

---

### Task 1: Rust — `FileDiff`/`DiffHunk`/`DiffLine` structs + `parse_git_diff_text`

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/workspace_tools.rs` (append new structs/fn after `read_remote_git_status` at line 317, new tests inside the existing `#[cfg(test)] mod tests` block starting at line 319)
- Test: inline in `apps/desktop/src-tauri/src/commands/workspace_tools.rs`'s `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: nothing from earlier tasks (first task).
- Produces: `pub struct DiffLine { pub origin: char, pub content: String, pub old_lineno: Option<u32>, pub new_lineno: Option<u32> }`, `pub struct DiffHunk { pub header: String, pub lines: Vec<DiffLine> }`, `pub struct FileDiff { pub path: String, pub status: String, pub hunks: Vec<DiffHunk> }` (all `#[derive(Serialize)]` + `#[serde(rename_all = "camelCase")]`, matching the project's existing serde convention in `commands/usage.rs:16` `UsageTotals`/`DayModel`), `fn parse_git_diff_text(text: &str) -> Vec<FileDiff>` — used by Task 3's `read_remote_git_diff`.

- [ ] **Step 1: Write the failing tests**

Add to the `#[cfg(test)] mod tests` block in `apps/desktop/src-tauri/src/commands/workspace_tools.rs` (after the existing `git_status_ignores_short_lines` test, before `npm_scripts_sorted_and_defaults_non_string_to_empty`):

```rust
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
 }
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run (from `apps/desktop/src-tauri/`): `cargo test diff_text_ -- --nocapture`
Expected: FAIL with `cannot find function \`parse_git_diff_text\` in this scope` (or similar "not found" compile error) since neither the structs nor the function exist yet.

- [ ] **Step 3: Write minimal implementation**

Add to `apps/desktop/src-tauri/src/commands/workspace_tools.rs`, immediately after `read_remote_git_status` (after line 317, before the `#[cfg(test)]` block):

```rust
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

pub fn parse_git_diff_text(text: &str) -> Vec<FileDiff> {
    let mut files: Vec<FileDiff> = Vec::new();
    let mut current: Option<FileDiff> = None;
    let mut old_lineno = 0u32;
    let mut new_lineno = 0u32;

    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("diff --git a/") {
            if let Some(f) = current.take() {
                files.push(f);
            }
            let path = rest.split(" b/").last().unwrap_or(rest).to_string();
            current = Some(FileDiff { path, status: "M".to_string(), hunks: vec![] });
        } else if let Some(f) = current.as_mut() {
            if line.starts_with("new file mode") {
                f.status = "A".to_string();
            } else if line.starts_with("deleted file mode") {
                f.status = "D".to_string();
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cargo test diff_text_ -- --nocapture`
Expected: PASS (7 tests: `diff_text_parses_single_hunk_modified_file`, `diff_text_parses_multiple_hunks_in_one_file`, `diff_text_parses_multiple_files`, `diff_text_marks_new_file_as_added`, `diff_text_marks_deleted_file_as_deleted`, `diff_text_parses_renamed_file`, `diff_text_empty_input_yields_no_files`)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/workspace_tools.rs
git commit -m "feat(desktop): add FileDiff/DiffHunk structs and unified-diff text parser"
```

---

### Task 2: Rust — local `read_git_diff` command (git2-based)

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/workspace_tools.rs` (append after `parse_git_diff_text` from Task 1, tests inline in the same `#[cfg(test)] mod tests` block)
- Test: inline in `apps/desktop/src-tauri/src/commands/workspace_tools.rs`'s `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: `FileDiff`, `DiffHunk`, `DiffLine` from Task 1.
- Produces: `pub async fn read_git_diff(folder: String) -> Result<Vec<FileDiff>, AppError>` — registered in Task 4's `lib.rs` handler list, called from Task 5's `lib/gitDiff.ts`.

- [ ] **Step 1: Write the failing test**

Add to the `#[cfg(test)] mod tests` block, after the Task 1 tests:

```rust
    fn diff_test_repo(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atelier-diff-test-{}-{}-{:?}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let repo = git2::Repository::init(&dir).unwrap();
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
        dir
    }

    #[test]
    fn local_git_diff_reports_modified_file_hunk() {
        let dir = diff_test_repo("modified");
        std::fs::write(dir.join("tracked.txt"), "line ONE\nline two\n").unwrap();

        let diffs = read_git_diff_blocking(dir.to_str().unwrap());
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

        let diffs = read_git_diff_blocking(dir.to_str().unwrap());
        let new_file = diffs.iter().find(|f| f.path == "new_file.txt").unwrap();
        assert_eq!(new_file.status, "?");
        assert!(new_file.hunks[0].lines.iter().any(|l| l.origin == '+' && l.content == "brand new"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn local_git_diff_on_clean_repo_yields_no_files() {
        let dir = diff_test_repo("clean");
        let diffs = read_git_diff_blocking(dir.to_str().unwrap());
        assert!(diffs.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cargo test local_git_diff_ -- --nocapture`
Expected: FAIL with `cannot find function \`read_git_diff_blocking\` in this scope`

- [ ] **Step 3: Write minimal implementation**

Add to `apps/desktop/src-tauri/src/commands/workspace_tools.rs`, after `parse_git_diff_text`:

```rust
fn diff_to_file_diffs(diff: &git2::Diff, statuses: &std::collections::HashMap<String, String>) -> Vec<FileDiff> {
    use std::cell::RefCell;
    let files: RefCell<Vec<FileDiff>> = RefCell::new(Vec::new());

    let _ = diff.foreach(
        &mut |delta, _progress| {
            let path = delta
                .new_file()
                .path()
                .or_else(|| delta.old_file().path())
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            let status = statuses.get(&path).cloned().unwrap_or_else(|| "M".to_string());
            files.borrow_mut().push(FileDiff { path, status, hunks: vec![] });
            true
        },
        None,
        Some(&mut |_delta, hunk| {
            let header = String::from_utf8_lossy(hunk.header()).trim_end().to_string();
            files.borrow_mut().last_mut().unwrap().hunks.push(DiffHunk { header, lines: vec![] });
            true
        }),
        Some(&mut |_delta, _hunk, line| {
            let origin = line.origin();
            if origin == 'F' || origin == 'H' {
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
    );

    files.into_inner()
}

fn read_git_diff_blocking(folder: &str) -> Vec<FileDiff> {
    let Ok(repo) = git2::Repository::discover(folder) else { return vec![] };
    let statuses = git_statuses(folder).unwrap_or_default();
    let mut opts = git2::DiffOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(true);
    let Ok(diff) = repo.diff_index_to_workdir(None, Some(&mut opts)) else { return vec![] };
    diff_to_file_diffs(&diff, &statuses)
}

#[tauri::command]
pub async fn read_git_diff(folder: String) -> Result<Vec<FileDiff>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_git_diff_blocking(&folder))
        .await
        .map_err(AppError::io)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cargo test local_git_diff_ -- --nocapture`
Expected: PASS (3 tests: `local_git_diff_reports_modified_file_hunk`, `local_git_diff_reports_untracked_file_as_added`, `local_git_diff_on_clean_repo_yields_no_files`)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/workspace_tools.rs
git commit -m "feat(desktop): add read_git_diff local command via git2 diff_index_to_workdir"
```

---

### Task 3: Rust — remote `read_remote_git_diff` command (SSH text parsing)

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/workspace_tools.rs` (append after `read_git_diff` from Task 2, tests inline)
- Test: inline in `apps/desktop/src-tauri/src/commands/workspace_tools.rs`'s `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: `parse_git_diff_text` from Task 1, `ssh_exec`/`check_ssh_output`/`shell_escape` from `crate::commands::ssh` (already imported at line 1), `AppError::io`/`AppError::ssh` from `crate::AppError`.
- Produces: `pub async fn read_remote_git_diff(host: String, folder: String) -> Result<Vec<FileDiff>, AppError>` — registered in Task 4's `lib.rs`, called from Task 5's `lib/gitDiff.ts`.

- [ ] **Step 1: Write the failing test**

Add to the `#[cfg(test)] mod tests` block, after Task 2's tests:

```rust
    #[test]
    fn remote_git_diff_inner_parses_ssh_stdout() {
        let stdout = b"diff --git a/x.txt b/x.txt\nindex 1111111..2222222 100644\n--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-old\n+new\n";
        let diffs = parse_git_diff_text(&String::from_utf8_lossy(stdout));
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].path, "x.txt");
    }
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cargo test remote_git_diff_inner_parses_ssh_stdout -- --nocapture`
Expected: FAIL — actually this test only exercises `parse_git_diff_text` (already implemented in Task 1), so it PASSES immediately with no new code. Skip straight to writing `read_remote_git_diff` itself, verified by the compile-time interface test below instead.

Replace the above with a compile-gated interface check — add this test instead, which fails to compile until `read_remote_git_diff_inner` exists:

```rust
    #[test]
    fn remote_git_diff_inner_builds_expected_ssh_command() {
        // read_remote_git_diff_inner shells `git diff --no-color -U3 -- .` in the
        // given folder; this only checks the function exists with the right
        // signature — actual SSH execution is exercised via check_ssh_output's
        // existing error-path tests in ssh.rs.
        let result = read_remote_git_diff_inner("nonexistent-host-for-test", "/tmp");
        assert!(result.is_err());
    }
```

Run: `cargo test remote_git_diff_inner_builds_expected_ssh_command -- --nocapture`
Expected: FAIL with `cannot find function \`read_remote_git_diff_inner\` in this scope`

- [ ] **Step 3: Write minimal implementation**

Add to `apps/desktop/src-tauri/src/commands/workspace_tools.rs`, after `read_git_diff`:

```rust
fn read_remote_git_diff_inner(host: &str, folder: &str) -> Result<Vec<FileDiff>, AppError> {
    let safe = shell_escape(folder);
    let output = ssh_exec(host, &format!("git -C '{}' diff --no-color -U3 -- .", safe))
        .output()
        .map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    let text = String::from_utf8_lossy(&output.stdout);
    Ok(parse_git_diff_text(&text))
}

#[tauri::command]
pub async fn read_remote_git_diff(host: String, folder: String) -> Result<Vec<FileDiff>, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_remote_git_diff_inner(&host, &folder))
        .await
        .map_err(AppError::io)?
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cargo test remote_git_diff_inner_builds_expected_ssh_command -- --nocapture`
Expected: PASS — a nonexistent SSH host makes `ssh_exec(...).output()` succeed at the process-spawn level but `check_ssh_output` returns `Err` for the non-zero exit / connection failure, which is mapped to `Err(AppError)`.

Also re-run the full module's test suite to confirm nothing regressed:

Run: `cargo test workspace_tools:: -- --nocapture`
Expected: PASS (all tests in the module, including Tasks 1–3's new tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/workspace_tools.rs
git commit -m "feat(desktop): add read_remote_git_diff SSH command using unified-diff parser"
```

---

### Task 4: Register both commands in `lib.rs`

**Files:**
- Modify: `apps/desktop/src-tauri/src/lib.rs:117-118` (insert immediately after `commands::workspace_tools::read_remote_git_status,`)

**Interfaces:**
- Consumes: `commands::workspace_tools::read_git_diff` (Task 2), `commands::workspace_tools::read_remote_git_diff` (Task 3).
- Produces: both commands become invokable from the frontend via `invoke("read_git_diff", ...)` / `invoke("read_remote_git_diff", ...)`, consumed by Task 5's `lib/gitDiff.ts`.

- [ ] **Step 1: Write the failing test**

There is no dedicated unit test for handler registration (none of the existing commands have one either — `generate_handler!` is a macro-time list, not a runtime-testable function). Verification is the build itself succeeding and the app exposing the two new command names. Confirm the commands are *not yet* wired by searching for them:

Run: `grep -n "read_git_diff" apps/desktop/src-tauri/src/lib.rs`
Expected: FAIL (no output) — the commands aren't registered yet.

- [ ] **Step 2: Run test to verify it fails**

(Same command as Step 1 — this task's "test" is the presence check, run once before and once after the edit.)

Run: `grep -n "read_git_diff" apps/desktop/src-tauri/src/lib.rs`
Expected: no matches (empty output, confirming the pre-edit state)

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src-tauri/src/lib.rs`, change:

```rust
            commands::workspace_tools::read_git_status,
            commands::workspace_tools::read_remote_git_status,
```

to:

```rust
            commands::workspace_tools::read_git_status,
            commands::workspace_tools::read_remote_git_status,
            commands::workspace_tools::read_git_diff,
            commands::workspace_tools::read_remote_git_diff,
```

- [ ] **Step 4: Run test to verify it passes**

Run: `grep -n "read_git_diff" apps/desktop/src-tauri/src/lib.rs`
Expected: PASS — two matches (`read_git_diff` and `read_remote_git_diff`)

Then confirm the crate still compiles clean:

Run: `cargo check` (from `apps/desktop/src-tauri/`)
Expected: PASS, no errors

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(desktop): register read_git_diff and read_remote_git_diff commands"
```

---

### Task 5: TS data layer — `lib/gitDiff.ts`

**Files:**
- Create: `apps/desktop/src/lib/gitDiff.ts`
- Test: `apps/desktop/src/lib/gitDiff.test.ts`

**Interfaces:**
- Consumes: `invoke` from `@tauri-apps/api/core` (as in `lib/usage.ts:1,25-31`); the `read_git_diff`/`read_remote_git_diff` command names from Task 4; field names must match the Rust `#[serde(rename_all = "camelCase")]` output from Task 1 (`oldLineno`, `newLineno`).
- Produces: `export type DiffLine`, `export type DiffHunk`, `export type FileDiff`, `export function readGitDiff(folder: string): Promise<FileDiff[]>`, `export function readRemoteGitDiff(host: string, folder: string): Promise<FileDiff[]>` — consumed by Task 8's `WorkspacePanel.tsx` and Task 6/7's molecule/organism prop types.

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/lib/gitDiff.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { readGitDiff, readRemoteGitDiff } from "./gitDiff";

describe("gitDiff", () => {
  it("readGitDiff invokes read_git_diff with the folder", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readGitDiff("/repo");
    expect(mocks.invoke).toHaveBeenCalledWith("read_git_diff", { folder: "/repo" });
  });

  it("readRemoteGitDiff invokes read_remote_git_diff with host and folder", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readRemoteGitDiff("box1", "/repo");
    expect(mocks.invoke).toHaveBeenCalledWith("read_remote_git_diff", { host: "box1", folder: "/repo" });
  });

  it("resolves the FileDiff[] the invoke call returns", async () => {
    const files = [{ path: "a.txt", status: "M", hunks: [] }];
    mocks.invoke.mockResolvedValue(files);
    const result = await readGitDiff("/repo");
    expect(result).toEqual(files);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/lib/gitDiff.test.ts`
Expected: FAIL with `Failed to resolve import "./gitDiff"` (the module doesn't exist yet)

- [ ] **Step 3: Write minimal implementation**

Create `apps/desktop/src/lib/gitDiff.ts`:

```ts
import { invoke } from "@tauri-apps/api/core";

export type DiffLine = {
  origin: "+" | "-" | " ";
  content: string;
  oldLineno: number | null;
  newLineno: number | null;
};

export type DiffHunk = { header: string; lines: DiffLine[] };

export type FileDiff = { path: string; status: string; hunks: DiffHunk[] };

export function readGitDiff(folder: string): Promise<FileDiff[]> {
  return invoke<FileDiff[]>("read_git_diff", { folder });
}

export function readRemoteGitDiff(host: string, folder: string): Promise<FileDiff[]> {
  return invoke<FileDiff[]>("read_remote_git_diff", { host, folder });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/lib/gitDiff.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/gitDiff.ts apps/desktop/src/lib/gitDiff.test.ts
git commit -m "feat(desktop): add gitDiff.ts IPC wrapper for read_git_diff commands"
```

---

### Task 6: Molecule — `DiffFileListItem`

**Files:**
- Create: `apps/desktop/src/components/molecules/DiffFileListItem.tsx`
- Test: `apps/desktop/src/components/molecules/DiffFileListItem.test.tsx`

**Interfaces:**
- Consumes: `FileDiff` type from Task 5's `lib/gitDiff.ts` (only needs `path`/`status`, not `hunks`); status-color convention mirrored from `apps/desktop/src/components/organisms/FileExplorer.tsx:207-219` (`A` → `oklch(0.72 0.19 148)` green, `D` → `var(--destructive)`, `?` → `var(--muted-foreground)`, else → `var(--amber)`).
- Produces: `export function DiffFileListItem({ path, status, selected, onSelect }: { path: string; status: string; selected: boolean; onSelect: () => void }): JSX.Element` — consumed by Task 8's `DiffPanel.tsx`.

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/components/molecules/DiffFileListItem.test.tsx`:

```tsx
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { DiffFileListItem } from "./DiffFileListItem";

describe("DiffFileListItem", () => {
  it("renders the path and status badge", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    expect(screen.getByText("src/a.rs")).toBeInTheDocument();
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("calls onSelect when clicked", () => {
    const onSelect = vi.fn();
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("applies selected styling when selected is true", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={true} onSelect={() => {}} />);
    expect(screen.getByRole("button").className).toContain("bg-muted/40");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/components/molecules/DiffFileListItem.test.tsx`
Expected: FAIL with `Failed to resolve import "./DiffFileListItem"`

- [ ] **Step 3: Write minimal implementation**

Create `apps/desktop/src/components/molecules/DiffFileListItem.tsx`:

```tsx
import { cn } from "@/lib/utils";

type Props = {
  path: string;
  status: string;
  selected: boolean;
  onSelect: () => void;
};

export function DiffFileListItem({ path, status, selected, onSelect }: Props) {
  const color =
    status === "A" ? "oklch(0.72 0.19 148)" :
    status === "D" ? "var(--destructive)" :
    status === "?" ? "var(--muted-foreground)" :
    "var(--amber)";

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex h-full w-full items-center gap-2 rounded px-3 py-1.5 text-left transition-colors hover:bg-muted/60 hover:text-foreground",
        selected ? "bg-muted/40 text-foreground" : "text-muted-foreground/40",
      )}
    >
      <span className="shrink-0 font-mono text-[9px] font-bold leading-none" style={{ color }}>
        {status}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-[10px]">{path}</span>
    </button>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/components/molecules/DiffFileListItem.test.tsx`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/DiffFileListItem.tsx apps/desktop/src/components/molecules/DiffFileListItem.test.tsx
git commit -m "feat(desktop): add DiffFileListItem molecule"
```

---

### Task 7: Molecule — `DiffHunkView` (unified + split layout)

**Files:**
- Create: `apps/desktop/src/components/molecules/DiffHunkView.tsx`
- Test: `apps/desktop/src/components/molecules/DiffHunkView.test.tsx`

**Interfaces:**
- Consumes: `DiffHunk`, `DiffLine` types from Task 5's `lib/gitDiff.ts`.
- Produces: `export function DiffHunkView({ hunk, layout }: { hunk: DiffHunk; layout: "unified" | "split" }): JSX.Element` — consumed by Task 8's `DiffPanel.tsx`.

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/components/molecules/DiffHunkView.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { DiffHunkView } from "./DiffHunkView";
import type { DiffHunk } from "@/lib/gitDiff";

const hunk: DiffHunk = {
  header: "@@ -1,3 +1,4 @@",
  lines: [
    { origin: " ", content: "fn main() {", oldLineno: 1, newLineno: 1 },
    { origin: "-", content: "    old_line();", oldLineno: 2, newLineno: null },
    { origin: "+", content: "    new_line();", oldLineno: null, newLineno: 2 },
    { origin: "+", content: "    another_line();", oldLineno: null, newLineno: 3 },
  ],
};

describe("DiffHunkView", () => {
  it("renders the hunk header", () => {
    render(<DiffHunkView hunk={hunk} layout="unified" />);
    expect(screen.getByText("@@ -1,3 +1,4 @@")).toBeInTheDocument();
  });

  it("unified mode renders every line in order", () => {
    render(<DiffHunkView hunk={hunk} layout="unified" />);
    const lines = screen.getAllByTestId("diff-line-unified");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toHaveTextContent("fn main() {");
    expect(lines[1]).toHaveTextContent("    old_line();");
    expect(lines[2]).toHaveTextContent("    new_line();");
    expect(lines[3]).toHaveTextContent("    another_line();");
  });

  it("split mode aligns removed and added lines into two columns padding the shorter side", () => {
    render(<DiffHunkView hunk={hunk} layout="split" />);
    const rows = screen.getAllByTestId("diff-split-row");
    // context line (row 0), then one -/+ pair (row 1), then a +/blank pair (row 2)
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("fn main() {");
    expect(rows[1]).toHaveTextContent("old_line();");
    expect(rows[1]).toHaveTextContent("new_line();");
    expect(rows[2]).toHaveTextContent("another_line();");
  });

  it("split mode does not render a left-column pair for an added-only trailing line", () => {
    render(<DiffHunkView hunk={hunk} layout="split" />);
    const rows = screen.getAllByTestId("diff-split-row");
    const lastRowLeftCell = rows[2].querySelector('[data-testid="diff-split-left"]');
    expect(lastRowLeftCell).toHaveTextContent("");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/components/molecules/DiffHunkView.test.tsx`
Expected: FAIL with `Failed to resolve import "./DiffHunkView"`

- [ ] **Step 3: Write minimal implementation**

Create `apps/desktop/src/components/molecules/DiffHunkView.tsx`:

```tsx
import { cn } from "@/lib/utils";
import type { DiffHunk, DiffLine } from "@/lib/gitDiff";

type Props = { hunk: DiffHunk; layout: "unified" | "split" };

const LINE_BG: Record<DiffLine["origin"], string> = {
  "+": "bg-emerald-500/10",
  "-": "bg-destructive/10",
  " ": "",
};

// Pairs removed/added lines positionally within the hunk so a split view can
// show them side by side, padding the shorter side with a blank cell — this
// is a layout concern only, the underlying DiffLine[] never changes.
function splitRows(lines: DiffLine[]): { left: DiffLine | null; right: DiffLine | null }[] {
  const rows: { left: DiffLine | null; right: DiffLine | null }[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.origin === " ") {
      rows.push({ left: line, right: line });
      i += 1;
      continue;
    }
    const removed: DiffLine[] = [];
    while (i < lines.length && lines[i].origin === "-") {
      removed.push(lines[i]);
      i += 1;
    }
    const added: DiffLine[] = [];
    while (i < lines.length && lines[i].origin === "+") {
      added.push(lines[i]);
      i += 1;
    }
    const max = Math.max(removed.length, added.length);
    for (let j = 0; j < max; j += 1) {
      rows.push({ left: removed[j] ?? null, right: added[j] ?? null });
    }
  }
  return rows;
}

export function DiffHunkView({ hunk, layout }: Props) {
  return (
    <div className="flex flex-col">
      <div className="bg-muted/30 px-2 py-1 font-mono text-[9px] text-muted-foreground/60">{hunk.header}</div>
      {layout === "unified" ? (
        <div>
          {hunk.lines.map((line, i) => (
            <div
              key={i}
              data-testid="diff-line-unified"
              className={cn("flex gap-2 px-2 font-mono text-[10px]", LINE_BG[line.origin])}
            >
              <span className="w-4 shrink-0 select-none text-muted-foreground/40">{line.origin}</span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap">{line.content}</span>
            </div>
          ))}
        </div>
      ) : (
        <div>
          {splitRows(hunk.lines).map((row, i) => (
            <div key={i} data-testid="diff-split-row" className="flex">
              <div
                data-testid="diff-split-left"
                className={cn("w-1/2 px-2 font-mono text-[10px] whitespace-pre-wrap", row.left && LINE_BG[row.left.origin])}
              >
                {row.left?.content ?? ""}
              </div>
              <div
                data-testid="diff-split-right"
                className={cn("w-1/2 px-2 font-mono text-[10px] whitespace-pre-wrap", row.right && LINE_BG[row.right.origin])}
              >
                {row.right?.content ?? ""}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/components/molecules/DiffHunkView.test.tsx`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/DiffHunkView.tsx apps/desktop/src/components/molecules/DiffHunkView.test.tsx
git commit -m "feat(desktop): add DiffHunkView molecule with unified and split layouts"
```

---

### Task 8: Organism — `DiffPanel`

**Files:**
- Create: `apps/desktop/src/components/organisms/DiffPanel.tsx`
- Test: `apps/desktop/src/components/organisms/DiffPanel.test.tsx`

**Interfaces:**
- Consumes: `FileDiff` type from Task 5's `lib/gitDiff.ts`; `DiffFileListItem` from Task 6; `DiffHunkView` from Task 7.
- Produces: `export function DiffPanel({ files }: { files: FileDiff[] }): JSX.Element` — consumed by Task 9's `WorkspacePanel.tsx`.

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/components/organisms/DiffPanel.test.tsx`:

```tsx
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { DiffPanel } from "./DiffPanel";
import type { FileDiff } from "@/lib/gitDiff";

const files: FileDiff[] = [
  {
    path: "src/a.rs",
    status: "M",
    hunks: [
      {
        header: "@@ -1,2 +1,2 @@",
        lines: [
          { origin: "-", content: "old", oldLineno: 1, newLineno: null },
          { origin: "+", content: "new", oldLineno: null, newLineno: 1 },
        ],
      },
    ],
  },
  { path: "src/b.rs", status: "A", hunks: [{ header: "@@ -0,0 +1,1 @@", lines: [{ origin: "+", content: "hi", oldLineno: null, newLineno: 1 }] }] },
];

describe("DiffPanel", () => {
  it("shows a 'no changes' state when files is empty", () => {
    render(<DiffPanel files={[]} />);
    expect(screen.getByText(/no changes/i)).toBeInTheDocument();
  });

  it("renders the file list and auto-selects the first file's hunks", () => {
    render(<DiffPanel files={files} />);
    expect(screen.getByText("src/a.rs")).toBeInTheDocument();
    expect(screen.getByText("src/b.rs")).toBeInTheDocument();
    expect(screen.getByText("old")).toBeInTheDocument();
    expect(screen.getByText("new")).toBeInTheDocument();
  });

  it("selecting a different file shows its hunks", () => {
    render(<DiffPanel files={files} />);
    fireEvent.click(screen.getByText("src/b.rs"));
    expect(screen.getByText("hi")).toBeInTheDocument();
    expect(screen.queryByText("old")).not.toBeInTheDocument();
  });

  it("toggling unified/split switches DiffHunkView's layout without refetching", () => {
    render(<DiffPanel files={files} />);
    fireEvent.click(screen.getByRole("button", { name: /split/i }));
    expect(screen.getAllByTestId("diff-split-row").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /unified/i }));
    expect(screen.getAllByTestId("diff-line-unified").length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/components/organisms/DiffPanel.test.tsx`
Expected: FAIL with `Failed to resolve import "./DiffPanel"`

- [ ] **Step 3: Write minimal implementation**

Create `apps/desktop/src/components/organisms/DiffPanel.tsx`:

```tsx
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { FileDiff } from "@/lib/gitDiff";
import { DiffFileListItem } from "@/components/molecules/DiffFileListItem";
import { DiffHunkView } from "@/components/molecules/DiffHunkView";

type Props = { files: FileDiff[] };

export function DiffPanel({ files }: Props) {
  const [selectedPath, setSelectedPath] = useState<string | null>(files[0]?.path ?? null);
  const [layout, setLayout] = useState<"unified" | "split">("unified");

  useEffect(() => {
    if (!files.some((f) => f.path === selectedPath)) {
      setSelectedPath(files[0]?.path ?? null);
    }
  }, [files, selectedPath]);

  if (files.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center px-4">
        <p className="text-center font-mono text-[10px] text-muted-foreground/30">No changes.</p>
      </div>
    );
  }

  const selected = files.find((f) => f.path === selectedPath) ?? files[0];

  return (
    <div className="flex min-h-0 flex-1">
      <div className="w-1/3 shrink-0 overflow-y-auto border-r border-border">
        {files.map((f) => (
          <DiffFileListItem
            key={f.path}
            path={f.path}
            status={f.status}
            selected={f.path === selected.path}
            onSelect={() => setSelectedPath(f.path)}
          />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="flex shrink-0 justify-end gap-1 border-b border-border px-2 py-1">
          <button
            type="button"
            onClick={() => setLayout("unified")}
            className={cn(
              "rounded px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em]",
              layout === "unified" ? "text-foreground" : "text-muted-foreground/40",
            )}
          >
            Unified
          </button>
          <button
            type="button"
            onClick={() => setLayout("split")}
            className={cn(
              "rounded px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em]",
              layout === "split" ? "text-foreground" : "text-muted-foreground/40",
            )}
          >
            Split
          </button>
        </div>
        {selected.hunks.length === 0 ? (
          <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">No hunks (rename only).</p>
        ) : (
          selected.hunks.map((hunk, i) => <DiffHunkView key={i} hunk={hunk} layout={layout} />)
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/components/organisms/DiffPanel.test.tsx`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/DiffPanel.tsx apps/desktop/src/components/organisms/DiffPanel.test.tsx
git commit -m "feat(desktop): add DiffPanel organism with file list and hunk detail view"
```

---

### Task 9: Wire the "diff" tab into `WorkspacePanel`

**Files:**
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx:41-42` (`Tab` union and `TABS` array)
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx:108` (state block, add `diffFiles`)
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx:131-136` (add `fetchGitDiff` alongside `fetchGitStatus`)
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx:152-156` (lazy-fetch `useEffect` gated on `activeTab`)
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx:158-173` (git-changed watcher effect, also trigger `fetchGitDiff`)
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx:422-425` (add the new tab body panel after the "agents" tab, before the "context" tab)
- Test: `apps/desktop/src/components/WorkspacePanel.test.tsx` (create if it doesn't already exist; if it exists, extend it — check first)

**Interfaces:**
- Consumes: `readGitDiff`/`readRemoteGitDiff`/`FileDiff` from Task 5's `lib/gitDiff.ts`, `DiffPanel` from Task 8, `localOrRemote` from `@/lib/workspaceIpc` (already imported at line 7).
- Produces: the `"diff"` tab is now selectable and renders live diff data — nothing further consumes this (final task).

- [ ] **Step 1: Write the failing test**

First check whether `apps/desktop/src/components/WorkspacePanel.test.tsx` already exists:

Run: `ls apps/desktop/src/components/WorkspacePanel.test.tsx 2>/dev/null; echo done`

If it does not exist, create it with the mocks the component needs (following the `vi.hoisted` + `vi.mock` pattern from `ContextInspector.test.tsx`):

```tsx
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(() => Promise.resolve(() => {})),
  readGitDiff: vi.fn(),
  readRemoteGitDiff: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@/lib/gitDiff", () => ({
  readGitDiff: mocks.readGitDiff,
  readRemoteGitDiff: mocks.readRemoteGitDiff,
}));
vi.mock("@/store/skills", () => ({
  useSkills: (sel: (s: unknown) => unknown) =>
    sel({ rows: [], status: "done", serverAvailable: true, view: vi.fn(), refresh: vi.fn(), install: vi.fn(), update: vi.fn(), upload: vi.fn() }),
}));
vi.mock("@/store/subagents", () => ({ useSubagents: () => undefined }));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: unknown) => unknown) =>
    sel({ workspaces: [], layouts: {}, openFile: vi.fn() }),
}));
vi.mock("@/store/recentFiles", () => ({ useRecentFiles: () => undefined }));

import { WorkspacePanel } from "./WorkspacePanel";

describe("WorkspacePanel diff tab", () => {
  it("fetches and renders the diff panel when the diff tab is selected", async () => {
    mocks.invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_git_status") return Promise.resolve({});
      return Promise.resolve(null);
    });
    mocks.readGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    render(
      <WorkspacePanel
        workspaceId="w1"
        folder="/repo"
        width={280}
        onRunScript={() => {}}
        onRunLog={() => {}}
      />,
    );

    fireEvent.click(screen.getByText("diff"));

    await waitFor(() => expect(mocks.readGitDiff).toHaveBeenCalledWith("/repo"));
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/components/WorkspacePanel.test.tsx`
Expected: FAIL — `screen.getByText("diff")` throws (no "diff" tab button exists yet), or `mocks.readGitDiff` is never called.

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/components/WorkspacePanel.tsx`:

1. Add the import near the other lib imports (after line 7's `localOrRemote` import):

```ts
import { readGitDiff, readRemoteGitDiff, type FileDiff } from "@/lib/gitDiff";
import { DiffPanel } from "@/components/organisms/DiffPanel";
```

2. Change line 41-42:

```ts
type Tab = "tools" | "files" | "skills" | "agents" | "claude.md" | "context";
const TABS: Tab[] = ["tools", "files", "skills", "agents", "claude.md", "context"];
```

to:

```ts
type Tab = "tools" | "files" | "skills" | "agents" | "claude.md" | "context" | "diff";
const TABS: Tab[] = ["tools", "files", "skills", "agents", "claude.md", "context", "diff"];
```

3. Add state near line 108 (after `const [gitStatus, setGitStatus] = useState<Record<string, string>>({});`):

```ts
  const [diffFiles, setDiffFiles] = useState<FileDiff[]>([]);
```

4. Add a fetch callback near line 131-136 (after `fetchGitStatus`):

```ts
  const fetchGitDiff = useCallback(() => {
    const fetcher = remoteHost ? readRemoteGitDiff(remoteHost, folder) : readGitDiff(folder);
    fetcher.then(setDiffFiles).catch(() => setDiffFiles([]));
  }, [folder, remoteHost]);
```

5. Reset `diffFiles` in the workspace-change effect (around line 139-150) — change:

```ts
  useEffect(() => {
    setFilter("");
    setSelectedSkill(null);
    setFilesCurrentPath([]);
    setCollapsedGroups(new Set(["make"]));
    setMakeSection(idle());
    setGitStatus({});
    fetchNpm();
    // Defer git status so it doesn't compete with the initial render
    const t = setTimeout(fetchGitStatus, 300);
    return () => clearTimeout(t);
  }, [fetchNpm, fetchGitStatus]);
```

to:

```ts
  useEffect(() => {
    setFilter("");
    setSelectedSkill(null);
    setFilesCurrentPath([]);
    setCollapsedGroups(new Set(["make"]));
    setMakeSection(idle());
    setGitStatus({});
    setDiffFiles([]);
    fetchNpm();
    // Defer git status so it doesn't compete with the initial render
    const t = setTimeout(fetchGitStatus, 300);
    return () => clearTimeout(t);
  }, [fetchNpm, fetchGitStatus]);
```

6. Extend the lazy-fetch effect at line 152-156 — change:

```ts
  useEffect(() => {
    if (activeTab === "skills" || activeTab === "context") {
      viewSkills(workspaceId, folder, remoteHost ?? null);
    }
  }, [activeTab, viewSkills, workspaceId, folder, remoteHost]);
```

to:

```ts
  useEffect(() => {
    if (activeTab === "skills" || activeTab === "context") {
      viewSkills(workspaceId, folder, remoteHost ?? null);
    }
    if (activeTab === "diff") {
      fetchGitDiff();
    }
  }, [activeTab, viewSkills, workspaceId, folder, remoteHost, fetchGitDiff]);
```

7. Extend the git-changed watcher effect at line 158-173 — change the debounced callback:

```ts
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(fetchGitStatus, 500);
```

to:

```ts
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        fetchGitStatus();
        if (activeTab === "diff") fetchGitDiff();
      }, 500);
```

   and add `fetchGitDiff` and `activeTab` to that effect's dependency array (the `[folder, remoteHost, fetchGitStatus]` at the end becomes `[folder, remoteHost, fetchGitStatus, fetchGitDiff, activeTab]`).

8. Add the new tab body panel after the "agents" tab block (after line 425's closing `</div>`, before the "Context tab" comment at line 426):

```tsx
      {/* Diff tab — uncommitted working-tree changes for this pane's folder */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "diff" && "hidden")}>
        <DiffPanel files={diffFiles} />
      </div>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/components/WorkspacePanel.test.tsx`
Expected: PASS

Then run the full desktop test suite to confirm no regressions:

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS (all existing + new tests)

And typecheck:

Run: `pnpm -r typecheck`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/WorkspacePanel.tsx apps/desktop/src/components/WorkspacePanel.test.tsx
git commit -m "feat(desktop): wire diff tab into WorkspacePanel with lazy fetch and git-watch refresh"
```
