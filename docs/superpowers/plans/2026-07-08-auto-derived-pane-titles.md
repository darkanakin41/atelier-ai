# Auto-Derived Pane Titles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Auto-derive a pane's title from the first user message in its Claude Code transcript, applied only when the user hasn't already renamed the pane.

**Architecture:** A new Rust module (`commands::session_title`) watches `~/.claude/projects/<encoded-cwd>/` for the new `.jsonl` transcript a freshly-launched `claude` process creates, scans it for the first `{"type":"user"}` line, and emits the derived text once over a Tauri event. The frontend (`usePtySession.ts`) starts this watch alongside `pty_start` (local agent sessions only — gated on `cwd` present and no `remoteHost`), and on receipt calls into a new Zustand store action that sets `session.name` only if it's still unset.

**Tech Stack:** Rust (`notify` crate, already a dependency), Tauri commands/events, TypeScript/React, Zustand, Vitest.

## Global Constraints

- Path-to-directory encoding: every non-alphanumeric character in the absolute cwd is replaced with `-` (verified against this machine's real `~/.claude/projects/*` entries, Claude Code v2.1.191 — no official spec, so covered by a table-driven unit test rather than trusted blindly).
- No `--session-id` flag exists; the transcript file is only identifiable after the fact by watching the directory for a new filename.
- The derived title is a **one-shot** value from the first user message — it is never refreshed again after being applied (no stored "summary" field exists in transcripts to refresh from).
- Feature is **local agent sessions only**: gated off when `remoteHost` is set or `session.kind !== "agent"`.
- A user-provided rename always wins — the derived title must never overwrite `session.name` once set, checked at the point of application (not just at watch-start time), since a rename can race the title arriving.

---

### Task 1: Rust — path encoding + transcript scanner (pure functions)

**Files:**
- Create: `apps/desktop/src-tauri/src/commands/session_title.rs`
- Modify: `apps/desktop/src-tauri/src/commands/mod.rs`

**Interfaces:**
- Produces: `pub fn encode_project_dir(cwd: &str) -> String`, `pub fn scan_first_user_message(path: &std::path::Path) -> Option<String>` — both consumed by Task 2's Tauri commands in the same file.

- [ ] **Step 1: Write the failing tests**

Create `apps/desktop/src-tauri/src/commands/session_title.rs` with just the test module:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn encodes_windows_drive_path() {
        assert_eq!(
            encode_project_dir(r"G:\projects\node\atelier-ai"),
            "G--projects-node-atelier-ai"
        );
    }

    #[test]
    fn encodes_worktree_path_with_dot_segment() {
        assert_eq!(
            encode_project_dir(r"G:\projects\node\atelier-ai\.claude\worktrees\feat-board-type-indicator"),
            "G--projects-node-atelier-ai--claude-worktrees-feat-board-type-indicator"
        );
    }

    #[test]
    fn encodes_unix_style_path() {
        assert_eq!(encode_project_dir("/home/user/project"), "-home-user-project");
    }

    fn write_temp_jsonl(lines: &[&str]) -> tempfile_path::TempFile {
        let file = tempfile_path::TempFile::new();
        let mut f = std::fs::File::create(&file.path).unwrap();
        for line in lines {
            writeln!(f, "{line}").unwrap();
        }
        file
    }

    #[test]
    fn finds_first_user_message_after_marker_lines() {
        let file = write_temp_jsonl(&[
            r#"{"type":"last-prompt","sessionId":"x"}"#,
            r#"{"type":"mode","mode":"normal"}"#,
            r#"{"parentUuid":null,"attachment":{"type":"hook_success"}}"#,
            r#"{"type":"user","message":{"content":"Fix the bug"}}"#,
        ]);
        assert_eq!(scan_first_user_message(&file.path), Some("Fix the bug".to_string()));
    }

    #[test]
    fn skips_array_content_and_empty_content_lines() {
        let file = write_temp_jsonl(&[
            r#"{"type":"user","message":{"content":[{"type":"text","text":"hi"}]}}"#,
            r#"{"type":"user","message":{"content":""}}"#,
            r#"garbage not json"#,
            r#"{"type":"user","message":{"content":"real message"}}"#,
        ]);
        assert_eq!(scan_first_user_message(&file.path), Some("real message".to_string()));
    }

    #[test]
    fn returns_none_when_no_user_message_present() {
        let file = write_temp_jsonl(&[r#"{"type":"mode","mode":"normal"}"#]);
        assert_eq!(scan_first_user_message(&file.path), None);
    }

    #[test]
    fn returns_none_for_missing_file() {
        assert_eq!(scan_first_user_message(std::path::Path::new("/no/such/file.jsonl")), None);
    }
}
```

This test module references a tiny local helper `tempfile_path::TempFile` that doesn't exist yet — replace it with a plain inline helper instead of a new dependency. Rewrite the test module's `write_temp_jsonl` to use `std::env::temp_dir()` directly:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write_temp_jsonl(name: &str, lines: &[&str]) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("session_title_test_{name}.jsonl"));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in lines {
            writeln!(f, "{line}").unwrap();
        }
        path
    }

    #[test]
    fn encodes_windows_drive_path() {
        assert_eq!(
            encode_project_dir(r"G:\projects\node\atelier-ai"),
            "G--projects-node-atelier-ai"
        );
    }

    #[test]
    fn encodes_worktree_path_with_dot_segment() {
        assert_eq!(
            encode_project_dir(r"G:\projects\node\atelier-ai\.claude\worktrees\feat-board-type-indicator"),
            "G--projects-node-atelier-ai--claude-worktrees-feat-board-type-indicator"
        );
    }

    #[test]
    fn encodes_unix_style_path() {
        assert_eq!(encode_project_dir("/home/user/project"), "-home-user-project");
    }

    #[test]
    fn finds_first_user_message_after_marker_lines() {
        let path = write_temp_jsonl("markers", &[
            r#"{"type":"last-prompt","sessionId":"x"}"#,
            r#"{"type":"mode","mode":"normal"}"#,
            r#"{"parentUuid":null,"attachment":{"type":"hook_success"}}"#,
            r#"{"type":"user","message":{"content":"Fix the bug"}}"#,
        ]);
        assert_eq!(scan_first_user_message(&path), Some("Fix the bug".to_string()));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn skips_array_content_and_empty_content_lines() {
        let path = write_temp_jsonl("skips", &[
            r#"{"type":"user","message":{"content":[{"type":"text","text":"hi"}]}}"#,
            r#"{"type":"user","message":{"content":""}}"#,
            r#"garbage not json"#,
            r#"{"type":"user","message":{"content":"real message"}}"#,
        ]);
        assert_eq!(scan_first_user_message(&path), Some("real message".to_string()));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn returns_none_when_no_user_message_present() {
        let path = write_temp_jsonl("none", &[r#"{"type":"mode","mode":"normal"}"#]);
        assert_eq!(scan_first_user_message(&path), None);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn returns_none_for_missing_file() {
        assert_eq!(scan_first_user_message(std::path::Path::new("/no/such/file.jsonl")), None);
    }
}
```

- [ ] **Step 2: Run tests to verify they fail (compile error — functions don't exist)**

Run: `cd apps/desktop/src-tauri && cargo test session_title`
Expected: FAIL to compile — `encode_project_dir`/`scan_first_user_message` not found.

- [ ] **Step 3: Implement the two functions above the test module**

Add to the top of `apps/desktop/src-tauri/src/commands/session_title.rs` (above `#[cfg(test)]`):

```rust
use std::io::BufRead;
use std::path::Path;

/// Claude Code encodes a project's absolute cwd into its transcript directory
/// name by replacing every non-alphanumeric character with `-` (verified
/// against this machine's ~/.claude/projects entries, Claude Code v2.1.191 —
/// no official spec exists for this, hence the table-driven tests below).
pub fn encode_project_dir(cwd: &str) -> String {
    cwd.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

/// Scans a transcript file for the first `{"type":"user","message":{"content":"<non-empty string>"}}`
/// line, skipping any marker/hook lines that precede it. Returns None if no
/// such line exists yet (e.g. content is a content-block array, or the file
/// has no user turn yet).
pub fn scan_first_user_message(path: &Path) -> Option<String> {
    let file = std::fs::File::open(path).ok()?;
    for line in std::io::BufReader::new(file).lines() {
        let Ok(line) = line else { continue };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
        if v.get("type").and_then(|t| t.as_str()) != Some("user") {
            continue;
        }
        if let Some(content) = v
            .get("message")
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str())
        {
            if !content.is_empty() {
                return Some(content.to_string());
            }
        }
    }
    None
}
```

- [ ] **Step 4: Register the module**

In `apps/desktop/src-tauri/src/commands/mod.rs`, add (alphabetical, matching existing order):

```rust
pub mod session_title;
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd apps/desktop/src-tauri && cargo test session_title`
Expected: PASS — all 7 tests green.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/session_title.rs apps/desktop/src-tauri/src/commands/mod.rs
git commit -m "feat(desktop): add cwd encoding and transcript scanner for session titles"
```

---

### Task 2: Rust — Tauri commands to start/stop the transcript watch

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/session_title.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: `encode_project_dir`, `scan_first_user_message` from Task 1 (same file).
- Produces: Tauri commands `session_title_watch_start(app, id: String, cwd: String)` and `session_title_watch_stop(app, id: String)`; emits a `"session-title"` event with payload `{ id: string, title: string }`. Consumed by Task 3's frontend transport.

- [ ] **Step 1: Add the state struct, event payload, and commands**

Add to `apps/desktop/src-tauri/src/commands/session_title.rs`, above the existing pure functions (after the `use` lines, before `encode_project_dir`):

```rust
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct TitleWatcherMap(pub std::sync::Mutex<HashMap<String, RecommendedWatcher>>);

#[derive(Serialize, Clone)]
struct SessionTitleEvent {
    id: String,
    title: String,
}

fn projects_dir(cwd: &str) -> Option<std::path::PathBuf> {
    dirs::home_dir().map(|h| h.join(".claude").join("projects").join(encode_project_dir(cwd)))
}

/// Starts watching the transcript directory for `cwd` for a NEW .jsonl file
/// (one not present at call time), then emits its first user message once
/// found. Silently no-ops if the home dir or watch setup can't be resolved —
/// this is a best-effort UX nicety, not a critical path.
#[tauri::command]
pub fn session_title_watch_start(app: AppHandle, id: String, cwd: String) {
    let Some(dir) = projects_dir(&cwd) else { return };
    let existing: HashSet<OsString> = std::fs::read_dir(&dir)
        .map(|rd| rd.filter_map(|e| e.ok().map(|e| e.file_name())).collect())
        .unwrap_or_default();
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }

    let app_c = app.clone();
    let id_c = id.clone();
    let Ok(mut watcher) = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        if !matches!(ev.kind, EventKind::Create(_) | EventKind::Modify(_)) {
            return;
        }
        for path in &ev.paths {
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(name) = path.file_name() else { continue };
            if existing.contains(name) {
                continue; // pre-existing file: not this session's transcript
            }
            if let Some(title) = scan_first_user_message(path) {
                let _ = app_c.emit(
                    "session-title",
                    SessionTitleEvent { id: id_c.clone(), title },
                );
            }
        }
    }) else {
        return;
    };
    if watcher.watch(&dir, RecursiveMode::NonRecursive).is_err() {
        return;
    }
    app.state::<TitleWatcherMap>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id, watcher);
}

#[tauri::command]
pub fn session_title_watch_stop(app: AppHandle, id: String) {
    app.state::<TitleWatcherMap>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
}
```

- [ ] **Step 2: Register state and commands in `lib.rs`**

In `apps/desktop/src-tauri/src/lib.rs`, in the `.setup(...)` closure, add after the `status_watch::StatusWatcherMap` line (line 20):

```rust
            app.manage(commands::session_title::TitleWatcherMap::default());
```

In the `tauri::generate_handler![...]` list, add after the `status_watch::status_watch_remote_stop` entry (line 62):

```rust
            commands::session_title::session_title_watch_start,
            commands::session_title::session_title_watch_stop,
```

- [ ] **Step 3: Verify it compiles**

Run: `cd apps/desktop/src-tauri && cargo build`
Expected: builds with no errors.

- [ ] **Step 4: Re-run the existing unit tests to confirm nothing broke**

Run: `cd apps/desktop/src-tauri && cargo test session_title`
Expected: PASS — same 7 tests from Task 1 still green (this task adds no new pure-function tests; the commands themselves are thin Tauri IPC wrappers, consistent with `status_watch_start`/`status_watch_stop` in this codebase which are also untested directly).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/session_title.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(desktop): add session-title watch/stop Tauri commands"
```

---

### Task 3: Frontend — thin IPC transport for the title watch

**Files:**
- Create: `apps/desktop/src/lib/sessionTitleTransport.ts`

**Interfaces:**
- Consumes: Tauri commands `session_title_watch_start`/`session_title_watch_stop` and event `session-title` from Task 2.
- Produces: `sessionTitleTransport.start(id, cwd)`, `sessionTitleTransport.stop(id)`, `sessionTitleTransport.onTitle(id, cb): () => void` — consumed by Task 5's `usePtySession.ts`.

No test file for this task — it's a thin Tauri IPC wrapper with no branching logic, matching `statusTransport.ts` in the same directory (also untested), per this project's testing conventions.

- [ ] **Step 1: Write the file**

```ts
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type SessionTitlePayload = { id: string; title: string };

export const sessionTitleTransport = {
  start: (id: string, cwd: string) =>
    invoke("session_title_watch_start", { id, cwd }).catch(() => {}),
  stop: (id: string) => invoke("session_title_watch_stop", { id }).catch(() => {}),
  onTitle: (id: string, cb: (title: string) => void): (() => void) => {
    let off: (() => void) | undefined;
    let cancelled = false;
    listen<SessionTitlePayload>("session-title", (e) => {
      if (e.payload.id === id) cb(e.payload.title);
    }).then((fn) => {
      if (cancelled) fn();
      else off = fn;
    });
    return () => {
      cancelled = true;
      off?.();
    };
  },
};
```

- [ ] **Step 2: Verify it typechecks**

Run: `cd apps/desktop && pnpm typecheck`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src/lib/sessionTitleTransport.ts
git commit -m "feat(desktop): add sessionTitleTransport IPC wrapper"
```

---

### Task 4: Frontend — title derivation/truncation helper

**Files:**
- Create: `apps/desktop/src/lib/sessionTitle.ts`
- Test: `apps/desktop/src/lib/sessionTitle.test.ts`

**Interfaces:**
- Produces: `deriveSessionTitle(rawMessage: string): string | undefined` — consumed by Task 9's `App.tsx` wiring.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect } from "vitest";
import { deriveSessionTitle } from "./sessionTitle";

describe("deriveSessionTitle", () => {
  it("returns the trimmed message unchanged when under the length limit", () => {
    expect(deriveSessionTitle("  Fix the login bug  ")).toBe("Fix the login bug");
  });

  it("collapses newlines and repeated whitespace into single spaces", () => {
    expect(deriveSessionTitle("Fix the\nlogin   bug\t\tplease")).toBe("Fix the login bug please");
  });

  it("truncates a long message to 59 chars plus an ellipsis", () => {
    const long = "a".repeat(100);
    const result = deriveSessionTitle(long)!;
    expect(result.length).toBe(60);
    expect(result.endsWith("…")).toBe(true);
    expect(result.slice(0, -1)).toBe("a".repeat(59));
  });

  it("returns undefined for an empty string", () => {
    expect(deriveSessionTitle("")).toBeUndefined();
  });

  it("returns undefined for a whitespace-only string", () => {
    expect(deriveSessionTitle("   \n\t  ")).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/desktop && pnpm vitest run src/lib/sessionTitle.test.ts`
Expected: FAIL — `./sessionTitle` module not found.

- [ ] **Step 3: Implement**

```ts
const MAX_TITLE_LENGTH = 60;

/**
 * Derives a display-ready pane title from a Claude transcript's first user
 * message: collapses whitespace, trims, and truncates with an ellipsis.
 * Returns undefined for blank input so callers can skip applying it.
 */
export function deriveSessionTitle(rawMessage: string): string | undefined {
  const flattened = rawMessage.replace(/\s+/g, " ").trim();
  if (!flattened) return undefined;
  return flattened.length > MAX_TITLE_LENGTH
    ? `${flattened.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`
    : flattened;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/desktop && pnpm vitest run src/lib/sessionTitle.test.ts`
Expected: PASS — all 5 tests green.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/sessionTitle.ts apps/desktop/src/lib/sessionTitle.test.ts
git commit -m "feat(desktop): add deriveSessionTitle helper"
```

---

### Task 5: Frontend — wire the title watch into `usePtySession`

**Files:**
- Modify: `apps/desktop/src/lib/usePtySession.ts`
- Modify: `apps/desktop/src/lib/usePtySession.test.tsx`

**Interfaces:**
- Consumes: `sessionTitleTransport` from Task 3.
- Produces: new `Options.onTitle?: (title: string) => void` field — consumed by Task 6's `Terminal.tsx`.

- [ ] **Step 1: Write the failing tests**

In `apps/desktop/src/lib/usePtySession.test.tsx`, add a mock block near the existing `mockStatus` mock (after line 54's `vi.mock("./statusTransport", ...)`):

```ts
const mockTitle = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  onTitleCb: undefined as undefined | ((title: string) => void),
  unTitle: vi.fn(),
}));
vi.mock("./sessionTitleTransport", () => ({
  sessionTitleTransport: {
    start: mockTitle.start,
    stop: mockTitle.stop,
    onTitle: (_id: string, cb: (title: string) => void) => {
      mockTitle.onTitleCb = cb;
      return mockTitle.unTitle;
    },
  },
}));
```

In the `beforeEach` block (after line 108's `mockStatus.onStatusCb = undefined;`), add:

```ts
    mockTitle.start.mockResolvedValue(undefined);
    mockTitle.onTitleCb = undefined;
```

Add a new `describe` block at the end of the file, before the final closing `});` of the outer `describe("usePtySession", ...)`:

```ts
  describe("session title watch", () => {
    it("starts the title watch when onTitle + cwd are provided locally", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onTitle = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "pwsh", args: [], cwd: "/home/user", onTitle }),
      );
      await act(async () => {});
      expect(mockTitle.start).toHaveBeenCalledWith(expect.any(String), "/home/user");
    });

    it("does not start the title watch when onTitle is absent", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "pwsh", args: [], cwd: "/home/user" }),
      );
      await act(async () => {});
      expect(mockTitle.start).not.toHaveBeenCalled();
    });

    it("does not start the title watch when cwd is absent", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onTitle = vi.fn();
      renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onTitle }));
      await act(async () => {});
      expect(mockTitle.start).not.toHaveBeenCalled();
    });

    it("does not start the title watch for remote sessions", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onTitle = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, {
          command: "ssh",
          args: [],
          cwd: "/home/user",
          remoteHost: "h1",
          onTitle,
        }),
      );
      await act(async () => {});
      expect(mockTitle.start).not.toHaveBeenCalled();
    });

    it("calls onTitle and stops the watch when a session-title event fires", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onTitle = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "pwsh", args: [], cwd: "/home/user", onTitle }),
      );
      await act(async () => {});
      act(() => {
        mockTitle.onTitleCb?.("Fix the login bug");
      });
      expect(onTitle).toHaveBeenCalledWith("Fix the login bug");
      expect(mockTitle.stop).toHaveBeenCalled();
    });

    it("cleanup stops the title watch and unsubscribes", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onTitle = vi.fn();
      const { unmount } = renderHook(() =>
        usePtySession("s1", ref as any, { command: "pwsh", args: [], cwd: "/home/user", onTitle }),
      );
      await act(async () => {});
      unmount();
      expect(mockTitle.unTitle).toHaveBeenCalled();
    });
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/desktop && pnpm vitest run src/lib/usePtySession.test.tsx -t "session title watch"`
Expected: FAIL — `onTitle` option unused, `mockTitle.start` never called.

- [ ] **Step 3: Implement in `usePtySession.ts`**

Add the import (after line 7's `import { statusTransport } from "./statusTransport";`):

```ts
import { sessionTitleTransport } from "./sessionTitleTransport";
```

Add `onTitle?: (title: string) => void;` to the `Options` type (after line 30's `statusPath?: string;`):

```ts
  onTitle?: (title: string) => void;
```

Declare a cleanup handle near the other disposables (after line 64's `let unStatus: (() => void) | undefined;`):

```ts
    let unTitle: (() => void) | undefined;
```

Insert the title-watch start logic right after the existing deterministic-status block (after line 167's closing `}` of the `if (options.deterministic) { ... }` block, before `try {` on line 169):

```ts
      if (options.onTitle && options.cwd && !options.remoteHost) {
        await sessionTitleTransport.start(ptySessionId, options.cwd);
        if (disposed) return;
        unTitle = sessionTitleTransport.onTitle(ptySessionId, (title) => {
          options.onTitle?.(title);
          sessionTitleTransport.stop(ptySessionId);
        });
      }
```

Add cleanup in the effect's return function (after line 210's `unStatus?.();`):

```ts
      unTitle?.();
      sessionTitleTransport.stop(ptySessionId);
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/desktop && pnpm vitest run src/lib/usePtySession.test.tsx`
Expected: PASS — all tests in the file green, including the 6 new ones.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/usePtySession.ts apps/desktop/src/lib/usePtySession.test.tsx
git commit -m "feat(desktop): wire session title watch into usePtySession"
```

---

### Task 6: Frontend — thread `onTitle` through `Terminal.tsx` and `SessionPane.tsx`

**Files:**
- Modify: `apps/desktop/src/components/Terminal.tsx`
- Modify: `apps/desktop/src/components/SessionPane.tsx`

**Interfaces:**
- Consumes: `usePtySession`'s `onTitle` option from Task 5.
- Produces: `Terminal`'s `onTitle?: (title: string) => void` prop and `SessionPane`'s `onTitleDetected?: (title: string) => void` prop — consumed by Task 9's `App.tsx`.

No new tests in this task — it's prop-threading with no branching logic (both components already have equivalent untested pass-through props like `onEvent`).

- [ ] **Step 1: Add the prop to `Terminal.tsx`**

Add to the `Props` type (after line 55's `statusPath?: string;`):

```ts
  onTitle?: (title: string) => void;
```

On line 68, add `onTitle` to the destructured props list:

```ts
  { sessionId, ptyId, kind, watchSessionId, workspaceId, command, args, cwd, env, deterministic, remoteHost, statusPath, fontSize, visible, rendererPool = DEFAULT_RENDERER_POOL, onExit, onEvent, onShortcut, onTitle },
```

Wire it into the `usePtySession` call (after line 332's `statusPath,` inside the options object):

```ts
    onTitle,
```

- [ ] **Step 2: Add the prop to `SessionPane.tsx`**

Add to the `Props` type (after line 45's `onEvent?: (event: SessionEvent) => void;`):

```ts
  onTitleDetected?: (title: string) => void;
```

Add to the destructured props (after line 75's `onEvent,`):

```ts
  onTitleDetected,
```

Pass it to `<Terminal ... />` (after line 324's `onEvent={onEvent}`):

```ts
          onTitle={onTitleDetected}
```

- [ ] **Step 3: Verify existing component tests still pass**

Run: `cd apps/desktop && pnpm vitest run src/components/SessionPane.test.tsx`
Expected: PASS — no existing test asserts on the full prop list, so this is additive and non-breaking.

- [ ] **Step 4: Verify typecheck**

Run: `cd apps/desktop && pnpm typecheck`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/Terminal.tsx apps/desktop/src/components/SessionPane.tsx
git commit -m "feat(desktop): thread onTitle prop through Terminal and SessionPane"
```

---

### Task 7: Frontend — `applyDerivedTitle` store action

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts`
- Modify: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Produces: `applyDerivedTitle(workspaceId: string, sessionId: string, title: string): void` — consumed by Task 9's `App.tsx`.

- [ ] **Step 1: Write the failing tests**

In `apps/desktop/src/store/workspaces.test.ts`, add after the `"renameSession sets the session name"` test (after line 754):

```ts
  it("applyDerivedTitle sets the session name when unset", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applyDerivedTitle(id, sid, "Fix the login bug");
    expect(findLeaf(layoutOf(id).root, sid)?.session.name).toBe("Fix the login bug");
  });

  it("applyDerivedTitle does not overwrite an existing user-set name", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().renameSession(id, sid, "my tab");
    useWorkspaces.getState().applyDerivedTitle(id, sid, "Fix the login bug");
    expect(findLeaf(layoutOf(id).root, sid)?.session.name).toBe("my tab");
  });
```

Add after the `"renameSession persists the updated layouts with the new name"` test (after line 1037):

```ts
  it("applyDerivedTitle persists the updated layouts with the new name", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().applyDerivedTitle("ws-1", sid, "Fix the login bug");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root.name).toBe("Fix the login bug");
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/desktop && pnpm vitest run src/store/workspaces.test.ts -t "applyDerivedTitle"`
Expected: FAIL — `applyDerivedTitle` is not a function.

- [ ] **Step 3: Implement**

Add to the `State` type interface (after line 122's `renameSession: (workspaceId: string, sessionId: string, name: string) => void;`):

```ts
  applyDerivedTitle: (workspaceId: string, sessionId: string, title: string) => void;
```

Add the action implementation, after the `renameSession` action (after line 789's closing `},`):

```ts
  applyDerivedTitle: (workspaceId, sessionId, title) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = replaceSession(layout.root, sessionId, (sess) =>
        sess.name ? sess : { ...sess, name: title },
      );
      if (root === layout.root) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/desktop && pnpm vitest run src/store/workspaces.test.ts`
Expected: PASS — all tests in the file green, including the 3 new ones.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(desktop): add applyDerivedTitle store action"
```

---

### Task 8: Frontend — wire it all together in `App.tsx`

**Files:**
- Modify: `apps/desktop/src/App.tsx`

**Interfaces:**
- Consumes: `deriveSessionTitle` (Task 4), `applyDerivedTitle` store action (Task 7), `SessionPane`'s `onTitleDetected` prop (Task 6).

No new tests in this task — `App.tsx` has no existing unit test file for this render path (it's the top-level shell); correctness is verified manually per Step 3 below.

- [ ] **Step 1: Add imports**

Add near the other `@/lib/*` imports (after line 22's `import { computeDropZone } from "@/lib/dropZone";`):

```ts
import { deriveSessionTitle } from "@/lib/sessionTitle";
```

- [ ] **Step 2: Add the store binding**

Add after line 59's `const renameSession = useWorkspaces((s) => s.renameSession);`:

```ts
  const applyDerivedTitle = useWorkspaces((s) => s.applyDerivedTitle);
```

- [ ] **Step 3: Wire the prop onto `<SessionPane>`**

Add after line 568's `onFlag={(flagged) => flagSession(wsId, session.sessionId, flagged)}`:

```ts
                                onTitleDetected={
                                  session.kind === "agent" && !session.name
                                    ? (title) => {
                                        const derived = deriveSessionTitle(title);
                                        if (derived) applyDerivedTitle(wsId, session.sessionId, derived);
                                      }
                                    : undefined
                                }
```

- [ ] **Step 4: Verify typecheck and full test suite**

Run: `cd apps/desktop && pnpm typecheck && pnpm -r test`
Expected: no type errors; full test suite passes (no existing test exercises this new prop path, so nothing should regress).

- [ ] **Step 5: Manual verification**

Run: `pnpm tauri:dev` from `apps/desktop/`. Open a workspace folder that has no prior Claude session, launch an agent pane, and type a first message (e.g. "help me refactor the login form"). Confirm:
- The pane's tab label updates from its default `#01`-style label to a title derived from that message, shortly after you send it.
- Manually renaming a pane (via its context menu) before or after that point is never overwritten by the derived title.
- A terminal (`SHELL`) pane and a remote-host agent pane never get an auto-derived title.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/App.tsx
git commit -m "feat(desktop): auto-derive pane titles from Claude transcript first message"
```

---

### Task 9: Update project docs

**Files:**
- Modify: `docs/architecture.md`

**Interfaces:** None — documentation only.

- [ ] **Step 1: Add a short note to the architecture doc**

Read `docs/architecture.md` first to find where PTY lifecycle / session state is described, and add a short paragraph next to that description (following the file's existing style) noting: pane titles can auto-derive from the first user message in the session's Claude Code transcript (`~/.claude/projects/<encoded-cwd>/<uuid>.jsonl`), applied once, local agent sessions only, never overriding a manual rename. Reference `commands::session_title` and `usePtySession`'s `onTitle` option as the entry points.

- [ ] **Step 2: Commit**

```bash
git add docs/architecture.md
git commit -m "docs(architecture): document auto-derived pane titles"
```
