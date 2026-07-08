# Auto-derived pane titles from Claude Code transcripts

## Problem

Pane/session titles (`PaneSession.name`) are purely user-provided today — nothing auto-populates them from what the agent is actually doing. The window title and pane header both already fall back from `session.name` to a generic `defaultLabel` (`App.tsx`, `SessionPane.tsx`), so a blank/default-named pane gives no clue which conversation it holds until you look inside it. `claude --resume` solves the analogous problem for its own picker by showing a label derived from each session's transcript; Atelier should do the same for its panes.

## Goal

When a pane launches `claude` with no existing `session.name`, derive a title from that session's own transcript data and apply it automatically, without ever overriding a name the user has set manually.

## Data source (verified against this machine, Claude Code v2.1.191)

- Claude Code writes one transcript per session at `~/.claude/projects/<encoded-cwd>/<session-uuid>.jsonl`.
- The encoding scheme observed: every non-alphanumeric character in the absolute cwd path is replaced with `-` (drive letter, colon, backslashes, dots in worktree paths, etc. all become `-`). Example: `G:\projects\node\atelier-ai` → `G--projects-node-atelier-ai`.
- No `--session-id` flag exists to pre-assign the UUID — it's only knowable by watching the directory after spawn.
- No `"type":"summary"` entries exist in current transcripts. The `--resume` picker's label must be derived live from the first user message, not a stored summary field. Confirmed via `grep` across all local transcripts: zero matches for `"type":"summary"`.
- The first real user turn looks like: `{"type":"user","message":{"role":"user","content":"<plain string>"},...}`. Earlier lines in the file are non-content markers (`"type":"last-prompt"`, `"type":"mode"`, `"type":"permission-mode"`, hook-attachment lines) — the scanner must skip these and take the first line where `message.content` is a non-empty string.

## Architecture

### Rust: new watcher, mirrors `commands::status_watch`

New module (e.g. `commands::session_title`), wired into the existing `pty_start` flow in `commands::pty`:

1. **Before spawn**: given the pane's launch `cwd`, compute the encoded project directory path and snapshot the set of `.jsonl` filenames currently present (may not exist yet — treat as empty).
2. **After spawn**: spawn a background poll task keyed to the pane's existing PTY session id (reuse the same `PtyMap` entry lifetime — the task must stop if `pty_kill` fires for that id before a title is found).
3. The task polls the directory at a short interval for a filename not in the snapshot. Once found, it tails that file, parsing line-by-line JSON, until it finds the first line matching `{"type":"user", "message":{"content": <non-empty string>}}`.
4. On match, emit the derived title once over the pane's existing Tauri Channel (same transport `pty_start` already streams output over), then the task exits. No further scanning happens for that pane — the title is a one-shot derivation, not a live-updating summary.
5. If the PTY is killed before a match is found, the task exits without emitting anything.

### Frontend

- A new event handler (alongside the existing PTY-output/status-event listeners) receives `{ paneSessionId, title }` and calls the existing `renameSession`-style store path, but **only if `session.name` is currently unset**. A user-provided rename — before or after this event fires — always wins and is never overwritten.
- Truncation/display formatting for long titles happens where `label`/`defaultLabel` are already composed (`App.tsx`, `SessionPane.tsx`), not in Rust — Rust hands over the raw first-message string.

## Known limitations (accepted for v1)

- **Same-cwd race**: if two panes are launched in the same cwd within one poll interval, the snapshot-diff could in principle match the wrong new file to the wrong pane. Panes are spawned serially from user clicks today, so this is a narrow window; not worth engineering around until it's an observed problem.
- **Encoding scheme is empirical, not documented**: derived by inspecting real directories on this machine, not from official Claude Code source/docs. If it turns out wrong for some path shape (e.g. non-ASCII characters), titles simply fail to derive for that pane — falls back to `defaultLabel`, no crash.
- **Static title**: once derived, the title does not update again even if the conversation's subject changes — this was a deliberate choice, not an oversight (no stored "summary" field exists to refresh from; re-deriving from the *latest* message would make titles jump around unpredictably).

## Testing

- **Rust**:
  - Unit test the cwd→directory-name encoding function against a table of known path → directory-name pairs, including the drive-letter and worktree-suffix cases observed on this machine.
  - Unit test the JSONL line-scanner against fixture lines: non-user marker lines preceding the real user line, an array-content line (skipped), an empty-string-content line (skipped), and the matching case.
- **Frontend**:
  - Unit test that the derived-title handler only applies when `session.name` is unset.
  - Unit test that a manual rename occurring after the derived-title event still takes precedence (store action ordering / no clobber).
