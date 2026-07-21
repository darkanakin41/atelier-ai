# Diff review panel — design

> Issue: [#174](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/174) · Date: 2026-07-21 · Status: approved, pre-implementation

## Goal

Show what an agent actually changed on disk — a diff viewer for a pane's working-tree folder, as a new tab in `WorkspacePanel`'s right-drawer, alongside `tools`/`files`/`skills`/`agents`/`claude.md`/`context`. Diffs uncommitted changes only (working tree vs HEAD/index) in v1 — no merge-base/upstream resolution. Purely a review surface: no accept/reject, since Atelier doesn't stage/commit on the user's behalf today.

`commands/workspace_tools.rs` already has the exact plumbing pattern to extend: `read_git_status`/`read_remote_git_status` use `git2::Repository::discover` locally (in-process, avoiding the Windows console-flash issue subprocess `git` calls have) and shell out over SSH for remote hosts.

## 1. Rust — `commands/workspace_tools.rs`

```rust
#[derive(Serialize)]
pub struct DiffLine {
    pub origin: char, // '+', '-', or ' '
    pub content: String,
    pub old_lineno: Option<u32>,
    pub new_lineno: Option<u32>,
}

#[derive(Serialize)]
pub struct DiffHunk {
    pub header: String, // e.g. "@@ -1,4 +1,6 @@"
    pub lines: Vec<DiffLine>,
}

#[derive(Serialize)]
pub struct FileDiff {
    pub path: String,
    pub status: String, // same single-char vocabulary as read_git_status: A/M/D/R/T/U/?
    pub hunks: Vec<DiffHunk>,
}
```

- `read_git_diff(folder: String) -> Result<Vec<FileDiff>, AppError>` (local): `git2::Repository::discover`, then `repo.diff_index_to_workdir(None, Some(&mut opts))` with `include_untracked(true)` so new files show a full-file "added" diff, consistent with `git_statuses`' `include_untracked`. Each `git2::Diff::foreach`/`print` callback maps hunk/line callbacks into `FileDiff`/`DiffHunk`/`DiffLine` — no raw patch text crosses the IPC boundary, so the frontend never parses diff syntax itself.
- `read_remote_git_diff(host: String, folder: String) -> Result<Vec<FileDiff>, AppError>` (remote): shells `git diff --no-color -U3 -- .` over SSH like `read_remote_git_status` does, then a `parse_git_diff_text(&str) -> Vec<FileDiff>` parser (unified-diff format: `diff --git`/`@@`/`+`/`-`/` ` line prefixes) produces the same `FileDiff` shape so the frontend is diff-source-agnostic.
- Both registered in `lib.rs`'s `tauri::generate_handler![...]` next to the existing git-status commands.

## 2. Frontend data layer — `lib/gitDiff.ts` (new)

```ts
export type DiffLine = { origin: "+" | "-" | " "; content: string; oldLineno: number | null; newLineno: number | null };
export type DiffHunk = { header: string; lines: DiffLine[] };
export type FileDiff = { path: string; status: string; hunks: DiffHunk[] };

export function readGitDiff(folder: string): Promise<FileDiff[]>
export function readRemoteGitDiff(host: string, folder: string): Promise<FileDiff[]>
```

Thin `invoke()` wrappers, mirroring `lib/usage.ts`'s `readLocalUsage`/`readRemoteUsage` pattern.

## 3. `WorkspacePanel.tsx`

- `Tab` union gains `"diff"`: `"tools" | "files" | "skills" | "agents" | "claude.md" | "context" | "diff"`.
- New `diffFiles` state (`FileDiff[]`), fetched via `localOrRemote(remoteHost, "read_git_diff", "read_remote_git_diff", { folder })` on the same trigger the existing `fetchGitStatus` uses: the debounced `git-changed` watcher event, and on workspace/tab change (only fetch when `activeTab === "diff"`, matching the existing `skills`/`context` lazy-fetch pattern at the `useEffect` keyed on `activeTab`).
- New tab body panel (same `cn("flex ... overflow-hidden", activeTab !== "diff" && "hidden")` pattern as the other tabs) rendering `<DiffPanel files={diffFiles} />`.

## 4. Frontend components (Atomic Design)

- `organisms/DiffPanel.tsx` (new) — left file list (reuses the same status-char badge styling `FileBrowser`/`gitStatus` already renders) + right detail pane for the selected file. Local state: `selectedPath`, `layout: "unified" | "split"` (per-file toggle, default unified).
- `molecules/DiffHunkView.tsx` (new) — renders one `DiffHunk`. Unified mode: stacked lines, `+`/`-`/` ` prefix with background tint (green/red/none). Split mode: two columns, aligning `-` (left) and `+` (right) lines by position within the hunk, blank-padding the shorter side — pure function of `DiffHunk.lines`, no re-fetch needed to switch modes.
- `molecules/DiffFileListItem.tsx` (new) — one row in the file list: status badge + path + click-to-select, mirrors the existing file-browser row styling.

## 5. Testing

- `commands/workspace_tools.rs`: `parse_git_diff_text` gets unit tests (single hunk, multiple hunks, added file, deleted file, renamed file) mirroring the existing `parse_git_status` test block; the local `git2`-based path gets an integration-style test against a scratch repo (create file, stage/modify, assert `FileDiff` shape) similar to how `git_statuses` would need to be tested (no existing test for that path today — this adds the first).
- `lib/gitDiff.test.ts`: thin, mirrors `lib/usage.ts`'s wrapper tests if any exist, otherwise skipped per the "Tauri IPC wrappers" test exemption in CLAUDE.md.
- `components/molecules/DiffHunkView.test.tsx`: unified mode renders lines in order with correct origin styling; split mode aligns added/removed lines into two columns and pads the shorter side.
- `components/organisms/DiffPanel.test.tsx`: file list renders from `files` prop; selecting a file shows its hunks; empty `files` shows a "no changes" state; unified/split toggle switches `DiffHunkView`'s mode without refetching.

## Scope boundary / non-goals

- No accept/reject or staging controls — purely a viewer/annotation surface.
- No merge-base/upstream diffing in v1 — working tree vs HEAD/index only, same scope as the existing git-status file list.
- No side-by-side comparison of sibling worktrees (mentioned in the issue as a future natural fit once worktree-per-pane lands) — out of scope until that feature exists.
- No new npm dependency — hunks arrive pre-computed from git2 (or the remote text parser), so the frontend only renders an already-structured `DiffHunk[]`.
