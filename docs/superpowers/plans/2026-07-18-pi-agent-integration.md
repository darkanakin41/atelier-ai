# Pi Agent Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Pi (`@earendil-works/pi-coding-agent`, CLI binary `pi`) as a third selectable Atelier agent alongside Claude Code/OpenCode/Codex, including local session-resume support via filesystem discovery of Pi's own auto-generated session id.

**Architecture:** `agents.ts` gets a new `AgentId` ("pi") and a new optional capability (`discoverSessionFlag`). A new Rust command (`discover_pi_session`) reads Pi's own on-disk session directory and returns the newest session's UUID. That lookup is awaited inside `usePtySession.ts`'s existing async launch effect — the same place `ensure_status_integration` and account activation already run — right before the process spawns, and its result is spliced onto the args `buildCommand` already produced. A new agent-agnostic `agentSessionStarted` boolean (parallel to Claude's `claudeSessionStarted`) tracks whether a pane has ever been launched before, gating whether discovery runs at all.

**Tech Stack:** TypeScript/React (desktop frontend), Rust/Tauri 2 (desktop backend), Vitest (frontend tests), `cargo test` (Rust tests).

## Global Constraints

- Spec: `docs/superpowers/specs/2026-07-18-pi-agent-integration-design.md` — follow it exactly; do not reintroduce the rejected "resolve session id inside `buildCommand`" approach (§2 of the spec explains why it doesn't fit).
- `buildCommand`, `buildSessionArgs`, `ClaudeSessionArg`, `resolveClaudeSessionArg` are **not modified** by this plan — Claude's existing resume path stays byte-for-byte identical.
- Pi session-id encoding, verified against `@earendil-works/pi-coding-agent@0.80.10`'s installed source (`session-manager.js:242-246,605-606,1210`): directory `~/.pi/agent/sessions/--<cwd with leading / or \ stripped once, then all /, \, : replaced with ->--/`, filename `<iso-timestamp-with-:.-as-->_<uuid>.jsonl`, "current session" = newest file by modified time.
- Remote (SSH) Pi session resume is explicitly out of scope — Pi only gets discover-based resume for local workspaces.
- Every new module needs unit tests per this project's testing conventions (`CLAUDE.md`).

---

### Task 1: Add Pi as a selectable agent

**Files:**
- Modify: `apps/desktop/src/lib/agents.ts`
- Modify: `apps/desktop/src/lib/agents.test.ts`

**Interfaces:**
- Produces: `AgentId` includes `"pi"`. `AgentCapabilities` gains `discoverSessionFlag?: string`. `AGENTS.pi` = `{ label: "Pi Coding Agent", command: "pwsh.exe", args: [...], capabilities: { supportsModel: true, supportsPlanMode: false, supportsScreenClassifyFallback: false, supportsSessionResume: false, discoverSessionFlag: "--session" } }`. Later tasks (2, 6) read `AGENTS[agentId].capabilities.discoverSessionFlag`.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/lib/agents.test.ts`, right after the existing `describe("codex agent", ...)` block closes (its closing `});` is on line 386) — insert as a new top-level `describe` immediately following it, before the next `describe("buildCommand claudeSession", ...)` block:

```ts
describe("pi agent", () => {
  it("local: bare launch runs pi", () => {
    const result = buildCommand("pi", "/p");
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", wrapLocal("pi")]);
  });

  it("local: model flag composes onto pi", () => {
    const result = buildCommand("pi", "/p", undefined, undefined, { model: "anthropic/claude-sonnet-4-20250514" });
    expect(result.args[3]).toBe(wrapLocal("pi --model anthropic/claude-sonnet-4-20250514"));
  });

  it("local: plan mode is silently dropped (pi has no equivalent)", () => {
    const result = buildCommand("pi", "/p", undefined, undefined, { planMode: true });
    expect(result.args[3]).toBe(wrapLocal("pi"));
  });

  it("remote: pi launches through the same ssh path as claude", () => {
    const result = buildCommand("pi", "/srv", "host", undefined, { model: "openai/gpt-5" });
    expect(result.command).toBe("ssh");
    expect(decodeRemoteScript(result.args[5])).toContain("pi --model 'openai/gpt-5'");
  });

  it("has no supportsSessionResume (Claude-only assign/resume path doesn't apply)", () => {
    expect(AGENTS.pi.capabilities.supportsSessionResume).toBe(false);
  });

  it("does not support the classifyScreen fallback (unverified TUI chrome)", () => {
    expect(AGENTS.pi.capabilities.supportsScreenClassifyFallback).toBe(false);
  });

  it("exposes --session as its discover-mode resume flag", () => {
    expect(AGENTS.pi.capabilities.discoverSessionFlag).toBe("--session");
  });
});
```

Also add, inside the existing `describe("agentBinaryName", ...)` block, a case covering `"pi"` (mirroring the existing codex case at line 60):

```ts
  it("resolves pi's binary name", () => {
    expect(agentBinaryName("pi")).toBe("pi");
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- agents.test.ts`
Expected: FAIL — `AGENTS.pi` is `undefined` (TypeScript will also fail to compile `"pi"` as an `AgentId`).

- [ ] **Step 3: Implement the agent entry**

In `apps/desktop/src/lib/agents.ts`, change line 1:

```ts
export type AgentId = "claude" | "opencode" | "codex" | "pi";
```

Add a new field to `AgentCapabilities` (after `supportsSessionResume`, around line 10):

```ts
  // The CLI has a session-id/resume flag pair to reattach a prior conversation.
  supportsSessionResume: boolean;
  // A flag to resume a session whose id must be *discovered* after the fact
  // (the agent mints its own id and can't accept a pre-assigned one from
  // Atelier), as opposed to supportsSessionResume's assign-then-resume model.
  // Resolved by usePtySession.ts, not buildCommand — see agents.ts's own
  // buildSessionArgs, which is untouched by this field.
  discoverSessionFlag?: string;
};
```

Add a new entry to `AGENTS` (after the `codex` entry, before the closing `};` around line 61):

```ts
  pi: {
    label: "Pi Coding Agent",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "pi"],
    capabilities: {
      supportsModel: true,
      supportsPlanMode: false,
      supportsScreenClassifyFallback: false,
      supportsSessionResume: false,
      discoverSessionFlag: "--session",
    },
  },
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- agents.test.ts`
Expected: PASS

- [ ] **Step 5: Typecheck**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: no errors (confirms every other `AGENTS`/`AgentId` consumer still compiles with the new union member).

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/lib/agents.ts apps/desktop/src/lib/agents.test.ts
git commit -m "feat(desktop): add Pi as a selectable agent"
```

---

### Task 2: Rust command to discover Pi's latest session id

**Files:**
- Create: `apps/desktop/src-tauri/src/commands/pi_session.rs`
- Modify: `apps/desktop/src-tauri/src/commands/mod.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs`

**Interfaces:**
- Produces: `#[tauri::command] pub fn discover_pi_session(cwd: String) -> Option<String>`, invoked from the frontend as `invoke<string | null>("discover_pi_session", { cwd })` (consumed by Task 6).
- Consumes: `dirs::home_dir()` (already a dependency, used identically in `remote_file.rs`).

- [ ] **Step 1: Write the failing tests**

Create `apps/desktop/src-tauri/src/commands/pi_session.rs` with just the test module first:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_cwd_replaces_windows_path_separators_and_colon() {
        assert_eq!(
            encode_cwd(r"C:\Users\darka\projects\foo"),
            "--C--Users-darka-projects-foo--"
        );
    }

    #[test]
    fn encode_cwd_replaces_unix_path_separators() {
        assert_eq!(encode_cwd("/home/user/my-project"), "--home-user-my-project--");
    }

    #[test]
    fn encode_cwd_strips_only_one_leading_separator() {
        // Matches Pi's own `replace(/^[/\\]/, "")` — a non-global regex, so
        // only the very first character is ever stripped.
        assert_eq!(encode_cwd("//already-double"), "---already-double--");
    }

    #[test]
    fn parse_session_id_extracts_uuid_from_filename() {
        assert_eq!(
            parse_session_id("2026-07-18T10-23-45-123Z_0190abcd-1234-7abc-8def-1234567890ab.jsonl"),
            Some("0190abcd-1234-7abc-8def-1234567890ab".to_string())
        );
    }

    #[test]
    fn parse_session_id_rejects_missing_extension() {
        assert_eq!(parse_session_id("2026-07-18T10-23-45-123Z_someid"), None);
    }

    #[test]
    fn parse_session_id_rejects_missing_underscore() {
        assert_eq!(parse_session_id("noUnderscoreHere.jsonl"), None);
    }

    #[test]
    fn latest_session_id_picks_the_newest_file_by_mtime() {
        let dir = std::env::temp_dir().join(format!("atelier-pi-session-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        std::fs::write(dir.join("2026-01-01T00-00-00-000Z_older-id.jsonl"), "").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(dir.join("2026-01-02T00-00-00-000Z_newer-id.jsonl"), "").unwrap();

        assert_eq!(latest_session_id(&dir), Some("newer-id".to_string()));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn latest_session_id_ignores_files_that_do_not_parse_as_sessions() {
        let dir = std::env::temp_dir().join(format!("atelier-pi-session-test-junk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        std::fs::write(dir.join(".DS_Store"), "").unwrap();
        std::fs::write(dir.join("2026-01-01T00-00-00-000Z_only-real-id.jsonl"), "").unwrap();

        assert_eq!(latest_session_id(&dir), Some("only-real-id".to_string()));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn latest_session_id_returns_none_for_a_missing_directory() {
        let dir = std::env::temp_dir().join("atelier-pi-session-test-does-not-exist");
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(latest_session_id(&dir), None);
    }

    #[test]
    fn latest_session_id_returns_none_for_an_empty_directory() {
        let dir = std::env::temp_dir().join(format!("atelier-pi-session-test-empty-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(latest_session_id(&dir), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml pi_session`
Expected: FAIL to compile — `encode_cwd`, `parse_session_id`, `latest_session_id` don't exist yet.

- [ ] **Step 3: Implement the module**

Prepend to `apps/desktop/src-tauri/src/commands/pi_session.rs` (above the `#[cfg(test)]` block):

```rust
use std::path::{Path, PathBuf};

// Mirrors Pi's own `resolvedCwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")`
// (session-manager.js, @earendil-works/pi-coding-agent) exactly: strip one
// leading slash/backslash, then replace every remaining `/`, `\`, `:` with
// `-`, wrapped in a `--...--` marker.
fn encode_cwd(cwd: &str) -> String {
    let stripped = cwd
        .strip_prefix('/')
        .or_else(|| cwd.strip_prefix('\\'))
        .unwrap_or(cwd);
    let replaced: String = stripped
        .chars()
        .map(|c| if c == '/' || c == '\\' || c == ':' { '-' } else { c })
        .collect();
    format!("--{replaced}--")
}

fn sessions_dir(cwd: &str) -> PathBuf {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    home.join(".pi").join("agent").join("sessions").join(encode_cwd(cwd))
}

// Pi's session filenames are `<iso-timestamp-with-:.-as-->_<uuid>.jsonl` —
// the id is everything after the last `_` and before the `.jsonl` extension.
fn parse_session_id(filename: &str) -> Option<String> {
    let stem = filename.strip_suffix(".jsonl")?;
    let (_, id) = stem.rsplit_once('_')?;
    Some(id.to_string())
}

// The session file whose id is "current" for a cwd — the newest by modified
// time — mirroring Pi's own `sessions.sort((a, b) => b.modified - a.modified)`
// resolution rule (session-manager.js).
fn latest_session_id(dir: &Path) -> Option<String> {
    let entries = std::fs::read_dir(dir).ok()?;
    let mut newest: Option<(std::time::SystemTime, String)> = None;
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
        let Some(id) = parse_session_id(name) else { continue };
        let Ok(metadata) = entry.metadata() else { continue };
        let Ok(modified) = metadata.modified() else { continue };
        if newest.as_ref().map_or(true, |(t, _)| modified > *t) {
            newest = Some((modified, id));
        }
    }
    newest.map(|(_, id)| id)
}

/// Discovers the id of the most recently active Pi session for `cwd`, or
/// `None` if Pi has never run there (or its session was never flushed to
/// disk). Local-only — Pi's own session storage isn't queried over SSH.
#[tauri::command]
pub fn discover_pi_session(cwd: String) -> Option<String> {
    latest_session_id(&sessions_dir(&cwd))
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml pi_session`
Expected: PASS (all 9 tests)

- [ ] **Step 5: Register the module and command**

In `apps/desktop/src-tauri/src/commands/mod.rs`, add (alphabetically, after `pending_registry`, before `pty`):

```rust
pub mod pending_registry;
pub mod pi_session;
pub mod pty;
```

In `apps/desktop/src-tauri/src/lib.rs`, add after `commands::scrollback::scrollback_clear,` (line 146):

```rust
            commands::scrollback::scrollback_clear,
            commands::pi_session::discover_pi_session,
        ])
```

- [ ] **Step 6: Build to verify registration compiles**

Run: `cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml`
Expected: builds cleanly, no warnings about an unregistered/unused command.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/pi_session.rs apps/desktop/src-tauri/src/commands/mod.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(desktop): add discover_pi_session command for local session-id discovery"
```

---

### Task 3: `agentSessionStarted` field across Session/store/restore

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts`
- Modify: `apps/desktop/src/store/workspaces.ts`
- Modify: `apps/desktop/src/store/workspaces.test.ts`
- Modify: `apps/desktop/src/lib/sessionRestore.ts`
- Modify: `apps/desktop/src/lib/sessionRestore.test.ts`

**Interfaces:**
- Produces: `Session.agentSessionStarted?: boolean`. Store action `markAgentSessionStarted(workspaceId: string, sessionId: string): void`. `resetSession` clears `agentSessionStarted`. `RestorableNode` (leaf variant) carries `agentSessionStarted?: boolean` verbatim through `toBlueprint`/`rehydrate`.
- Consumes: `replaceSession`, `persistSessions` (existing internals of `workspaces.ts`, used identically to `markClaudeSessionStarted`).

- [ ] **Step 1: Write the failing tests**

In `apps/desktop/src/store/workspaces.test.ts`, add immediately after the existing `markClaudeSessionStarted is a no-op for an unknown sessionId` test (after line 1028):

```ts
  it("markAgentSessionStarted flips agentSessionStarted to true", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markAgentSessionStarted(id, sid);
    expect(leavesOf(id)[0].session.agentSessionStarted).toBe(true);
  });

  it("markAgentSessionStarted is idempotent — a second call does not re-persist", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markAgentSessionStarted(id, sid);

    const before = leavesOf(id)[0].session;
    useWorkspaces.getState().markAgentSessionStarted(id, sid);
    const after = leavesOf(id)[0].session;

    expect(after).toBe(before);
  });

  it("markAgentSessionStarted is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const before = leavesOf(id)[0].session;
    useWorkspaces.getState().markAgentSessionStarted(id, "nonexistent-session");
    expect(leavesOf(id)[0].session).toEqual(before);
  });
```

Also find the existing `resetSession` test(s) (search for `resetSession` in the same file) and add:

```ts
  it("resetSession clears agentSessionStarted", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markAgentSessionStarted(id, sid);
    expect(leavesOf(id)[0].session.agentSessionStarted).toBe(true);

    useWorkspaces.getState().resetSession(id, sid);
    expect(leavesOf(id)[0].session.agentSessionStarted).toBeUndefined();
  });
```

In `apps/desktop/src/lib/sessionRestore.test.ts`, add after the `leaves claudeSessionId/claudeSessionStarted undefined for a session that never had one` test (after line 120):

```ts
  it("round-trips agentSessionStarted through blueprint + rehydrate, unchanged", () => {
    const layout = {
      root: makeLeaf({
        sessionId: "s1", kind: "agent", status: "working",
        agentSessionStarted: true,
      }),
      activeSessionId: "s1",
    };
    const bp = toBlueprint(layout);
    const back = rehydrate(bp);
    const leaf2 = collectLeaves(back.root)[0];
    expect(leaf2.session.agentSessionStarted).toBe(true);
  });

  it("leaves agentSessionStarted undefined for a session that never had one", () => {
    const layout = { root: makeLeaf({ sessionId: "s1", kind: "agent", status: "working" }), activeSessionId: "s1" };
    const back = rehydrate(toBlueprint(layout));
    const leaf2 = collectLeaves(back.root)[0];
    expect(leaf2.session.agentSessionStarted).toBeUndefined();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts sessionRestore.test.ts`
Expected: FAIL — `markAgentSessionStarted` is not a function; `agentSessionStarted` is not a recognized field (TS error).

- [ ] **Step 3: Add the field to `Session`**

In `apps/desktop/src/lib/workspaceTypes.ts`, add after `claudeSessionStarted?: boolean;` (after line 33):

```ts
  // Whether this pane's agent process has ever been launched before, for
  // agents that resolve their resumable session id by discovery rather than
  // Atelier pre-assigning one (see agents.ts's discoverSessionFlag). Generic
  // and agent-agnostic, unlike claudeSessionId/claudeSessionStarted.
  agentSessionStarted?: boolean;
```

- [ ] **Step 4: Add the store action and wire `resetSession`**

In `apps/desktop/src/store/workspaces.ts`, add `markAgentSessionStarted` to the store interface, right after `markClaudeSessionStarted` (after line 188):

```ts
  markClaudeSessionStarted: (workspaceId: string, sessionId: string) => void;
  markAgentSessionStarted: (workspaceId: string, sessionId: string) => void;
```

Add the implementation right after the `markClaudeSessionStarted` action body (after line 1129, mirroring it exactly):

```ts
  markAgentSessionStarted: (workspaceId, sessionId) => {
    // agentSessionStarted is part of the restore blueprint — persist immediately,
    // same as markClaudeSessionStarted. No-op (and no persist) if already true or
    // the session isn't found — replaceSession returns the same root reference.
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = replaceSession(layout.root, sessionId, (sess) =>
        sess.agentSessionStarted ? sess : { ...sess, agentSessionStarted: true },
      );
      if (root === layout.root) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },
```

In `resetSession`'s `replaceSession` callback (line 1089-1097), add `agentSessionStarted: undefined,` alongside `claudeSessionStarted: undefined,`:

```ts
      const root = replaceSession(layout.root, sessionId, (sess) => ({
        ...sess,
        epoch: (sess.epoch ?? 0) + 1,
        status: "working" as const,
        unread: false,
        claudeSessionId: sess.kind === "agent" ? crypto.randomUUID() : sess.claudeSessionId,
        claudeSessionStarted: undefined,
        agentSessionStarted: undefined,
        scrollbackId: crypto.randomUUID(),
      }));
```

Also update the comment above `resetSession` (line 1081-1083) to mention the new field:

```ts
    // epoch/status/unread are runtime-only; intentionally NOT persisted to the
    // restore blueprint. claudeSessionId/claudeSessionStarted/agentSessionStarted
    // ARE persisted — a reset means the next launch starts a genuinely new
    // conversation, for any agent.
```

- [ ] **Step 5: Carry the field through the restore blueprint**

In `apps/desktop/src/lib/sessionRestore.ts`, add to the `RestorableNode` leaf type (after `claudeSessionStarted?: boolean;`, line 17):

```ts
      claudeSessionStarted?: boolean;
      agentSessionStarted?: boolean;
```

Add to `nodeToBlueprint` (after `claudeSessionStarted: node.session.claudeSessionStarted,`, line 47):

```ts
      claudeSessionStarted: node.session.claudeSessionStarted,
      agentSessionStarted: node.session.agentSessionStarted,
```

Add to `blueprintToNode`'s `makeLeaf(...)` call (after `claudeSessionStarted: bp.claudeSessionStarted,`, line 83):

```ts
      claudeSessionStarted: bp.claudeSessionStarted,
      // No id to backfill (unlike claudeSessionId) — just carried through
      // verbatim, same as claudeSessionStarted.
      agentSessionStarted: bp.agentSessionStarted,
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts sessionRestore.test.ts`
Expected: PASS

- [ ] **Step 7: Typecheck**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: no errors

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts apps/desktop/src/lib/sessionRestore.ts apps/desktop/src/lib/sessionRestore.test.ts
git commit -m "feat(desktop): track agentSessionStarted per pane, persisted across restarts"
```

---

### Task 4: Discovery + arg-splicing inside `usePtySession`

**Files:**
- Modify: `apps/desktop/src/lib/usePtySession.ts`
- Modify: `apps/desktop/src/lib/usePtySession.test.tsx`

**Interfaces:**
- Consumes: `AGENTS[agentId].capabilities.discoverSessionFlag` (Task 1), `invoke("discover_pi_session", { cwd })` (Task 2), `Session.agentSessionStarted` (Task 3, threaded in Task 6 — for this task it's just a new `Options` field).
- Produces: `Options.agentSessionStarted?: boolean`. The effect appends `[discoverSessionFlag, discoveredId]` to the args passed to `tauriTransport.start` when applicable.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/lib/usePtySession.test.tsx`, in a new `describe` block placed after the existing tests that cover `tauriTransport.start` args (near the `"calls tauriTransport.start with correct params"` test, e.g. right after it):

```ts
  describe("discover-mode session resume (Pi)", () => {
    it("does not call discover_pi_session on a pane's first-ever launch", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "pi", agentSession: true,
          command: "pwsh", args: ["-NoProfile", "pi"], cwd: "/home/user",
          agentSessionStarted: false,
        }),
      );
      await act(async () => {});
      expect(mockInvoke).not.toHaveBeenCalledWith("discover_pi_session", expect.anything());
      expect(mockTransport.start).toHaveBeenCalledWith(
        expect.objectContaining({ args: ["-NoProfile", "pi"] }),
        expect.any(Function),
      );
    });

    it("appends the discovered session id on a relaunch", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "discover_pi_session" ? Promise.resolve("discovered-uuid") : Promise.resolve(undefined),
      );
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "pi", agentSession: true,
          command: "pwsh", args: ["-NoProfile", "pi"], cwd: "/home/user",
          agentSessionStarted: true,
        }),
      );
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("discover_pi_session", { cwd: "/home/user" });
      expect(mockTransport.start).toHaveBeenCalledWith(
        expect.objectContaining({ args: ["-NoProfile", "pi", "--session", "discovered-uuid"] }),
        expect.any(Function),
      );
    });

    it("leaves args unchanged when no prior session is discovered", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "discover_pi_session" ? Promise.resolve(null) : Promise.resolve(undefined),
      );
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "pi", agentSession: true,
          command: "pwsh", args: ["-NoProfile", "pi"], cwd: "/home/user",
          agentSessionStarted: true,
        }),
      );
      await act(async () => {});
      expect(mockTransport.start).toHaveBeenCalledWith(
        expect.objectContaining({ args: ["-NoProfile", "pi"] }),
        expect.any(Function),
      );
    });

    it("never calls discover_pi_session for an agent with no discoverSessionFlag (Claude)", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "claude", agentSession: true,
          command: "pwsh", args: ["claude"], cwd: "/home/user",
          agentSessionStarted: true,
        }),
      );
      await act(async () => {});
      expect(mockInvoke).not.toHaveBeenCalledWith("discover_pi_session", expect.anything());
    });
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- usePtySession.test.tsx`
Expected: FAIL — `agentSessionStarted` isn't a recognized `Options` field (TS error) and no discovery call is ever made, so the "appends the discovered session id" assertion fails.

- [ ] **Step 3: Implement the discovery step**

In `apps/desktop/src/lib/usePtySession.ts`, add to the `Options` type (after `agentSession: boolean;`, line 59):

```ts
  /** Whether this pane's agent process has been launched at least once before —
   * gates whether discover-mode session resume (Pi) attempts a lookup at all. */
  agentSessionStarted?: boolean;
```

In the launch effect, right before the `try { await tauriTransport.start(...)` block (before line 320), insert:

```ts
      let launchArgs = options.args;
      const discoverFlag = AGENTS[options.agentId]?.capabilities.discoverSessionFlag;
      if (discoverFlag && options.agentSessionStarted && options.cwd) {
        const discovered = await invoke<string | null>("discover_pi_session", { cwd: options.cwd });
        if (disposed) return;
        if (discovered) launchArgs = [...options.args, discoverFlag, discovered];
      }

      try {
        await tauriTransport.start(
          {
            id: ptySessionId,
            command: options.command,
            args: launchArgs,
```

(Only the `args: options.args,` line inside the `tauriTransport.start` call changes, to `args: launchArgs,` — everything else in that call stays the same.)

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- usePtySession.test.tsx`
Expected: PASS (including every pre-existing test in the file — confirms this is additive)

- [ ] **Step 5: Typecheck**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: no errors

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/lib/usePtySession.ts apps/desktop/src/lib/usePtySession.test.tsx
git commit -m "feat(desktop): resolve Pi's discovered session id before spawn"
```

---

### Task 5: Flip `agentSessionStarted` on first completed turn

**Files:**
- Create: `apps/desktop/src/lib/agentSession.ts`
- Create: `apps/desktop/src/lib/agentSession.test.ts`
- Modify: `apps/desktop/src/components/organisms/WorkspacePaneLayer.tsx`
- Modify: `apps/desktop/src/components/organisms/WorkspacePaneLayer.test.tsx`

**Interfaces:**
- Produces: `shouldMarkAgentSessionStarted(session: Session): boolean` (in `agentSession.ts`, mirroring `claudeSession.ts`'s `shouldMarkClaudeSessionStarted`).
- Consumes: `AGENTS[ws.agentId].capabilities.discoverSessionFlag` (Task 1), `markClaudeSessionStarted`/`markAgentSessionStarted` (existing/Task 3), `shouldMarkClaudeSessionStarted` (existing, `claudeSession.ts`).

- [ ] **Step 1: Write the failing test for the new helper**

Create `apps/desktop/src/lib/agentSession.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { shouldMarkAgentSessionStarted } from "@/lib/agentSession";
import type { Session } from "@/lib/workspaceTypes";

function makeSession(overrides: Partial<Session> = {}): Session {
  return { sessionId: "s1", kind: "agent", status: "working", ...overrides };
}

describe("shouldMarkAgentSessionStarted", () => {
  it("is true for an agent-kind session that has never started", () => {
    expect(shouldMarkAgentSessionStarted(makeSession())).toBe(true);
  });

  it("is false once agentSessionStarted is already true", () => {
    expect(shouldMarkAgentSessionStarted(makeSession({ agentSessionStarted: true }))).toBe(false);
  });

  it("is false for a non-agent session kind", () => {
    expect(shouldMarkAgentSessionStarted(makeSession({ kind: "terminal" }))).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- agentSession.test.ts`
Expected: FAIL — `@/lib/agentSession` doesn't exist.

- [ ] **Step 3: Implement the helper**

Create `apps/desktop/src/lib/agentSession.ts`:

```ts
import type { Session } from "@/lib/workspaceTypes";

// Whether this pane's first completed turn should flip agentSessionStarted to
// true. Generic/agent-agnostic counterpart to claudeSession.ts's
// shouldMarkClaudeSessionStarted — used for agents whose session resume works
// by discovery (see agents.ts's discoverSessionFlag) rather than a
// pre-assigned id. False once already true, or for non-agent panes.
export function shouldMarkAgentSessionStarted(session: Session): boolean {
  return session.kind === "agent" && !session.agentSessionStarted;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- agentSession.test.ts`
Expected: PASS

- [ ] **Step 5: Write the failing WorkspacePaneLayer tests**

In `apps/desktop/src/components/organisms/WorkspacePaneLayer.test.tsx`, add `markAgentSessionStarted: vi.fn(),` to `mockWorkspacesStore` (after `markClaudeSessionStarted: vi.fn(),`, line 58):

```ts
  markClaudeSessionStarted: vi.fn(),
  markAgentSessionStarted: vi.fn(),
```

Add tests inside the existing `describe("onFirstSubmit", ...)` block (after the `"marks the Claude session started on first submit"` test, after line 307):

```ts
      it("marks the agent session started on first submit for a discover-mode agent (Pi)", () => {
        const pending = {
          ...leaf,
          session: { ...leaf.session, claudeSessionId: undefined, agentSessionStarted: false },
        };
        renderLeafClosure({ ws: { ...ws, agentId: "pi" } })(pending).props.onFirstSubmit();
        expect(mockWorkspacesStore.markAgentSessionStarted).toHaveBeenCalledWith("ws1", "s1");
      });

      it("does not call markAgentSessionStarted for an agent without discoverSessionFlag (Claude)", () => {
        const pending = { ...leaf, session: { ...leaf.session, claudeSessionId: "uuid" } };
        renderLeafClosure()(pending).props.onFirstSubmit();
        expect(mockWorkspacesStore.markAgentSessionStarted).not.toHaveBeenCalled();
      });

      it("does not call markAgentSessionStarted once it is already true", () => {
        const pending = {
          ...leaf,
          session: { ...leaf.session, claudeSessionId: undefined, agentSessionStarted: true },
        };
        const onFirstSubmit = renderLeafClosure({ ws: { ...ws, agentId: "pi" } })(pending).props.onFirstSubmit;
        // agentSessionStarted already true AND no claudeSessionId pending — nothing left to mark.
        expect(onFirstSubmit).toBeUndefined();
      });
```

- [ ] **Step 6: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- WorkspacePaneLayer.test.tsx`
Expected: FAIL — `markAgentSessionStarted` is never called; `onFirstSubmit` is `undefined` for the pending-Pi-session fixture (current code only checks `shouldMarkClaudeSessionStarted`).

- [ ] **Step 7: Wire the composed handler**

In `apps/desktop/src/components/organisms/WorkspacePaneLayer.tsx`, add the import (after `import { shouldMarkClaudeSessionStarted } from "@/lib/claudeSession";`, line 14):

```ts
import { shouldMarkClaudeSessionStarted } from "@/lib/claudeSession";
import { shouldMarkAgentSessionStarted } from "@/lib/agentSession";
```

Add the store selector (after `const markClaudeSessionStarted = useWorkspaces((s) => s.markClaudeSessionStarted);`, line 66):

```ts
  const markClaudeSessionStarted = useWorkspaces((s) => s.markClaudeSessionStarted);
  const markAgentSessionStarted = useWorkspaces((s) => s.markAgentSessionStarted);
```

Replace the `onFirstSubmit` prop (lines 217-221) with:

```ts
                  onFirstSubmit={(() => {
                    const marksClaude = shouldMarkClaudeSessionStarted(session);
                    const marksAgent =
                      !!AGENTS[ws.agentId]?.capabilities.discoverSessionFlag &&
                      shouldMarkAgentSessionStarted(session);
                    if (!marksClaude && !marksAgent) return undefined;
                    return () => {
                      if (marksClaude) markClaudeSessionStarted(wsId, session.sessionId);
                      if (marksAgent) markAgentSessionStarted(wsId, session.sessionId);
                    };
                  })()}
```

- [ ] **Step 8: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- WorkspacePaneLayer.test.tsx`
Expected: PASS (including the pre-existing `"marks the Claude session started on first submit"` test — confirms Claude's path is untouched)

- [ ] **Step 9: Typecheck**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: no errors

- [ ] **Step 10: Commit**

```bash
git add apps/desktop/src/lib/agentSession.ts apps/desktop/src/lib/agentSession.test.ts apps/desktop/src/components/organisms/WorkspacePaneLayer.tsx apps/desktop/src/components/organisms/WorkspacePaneLayer.test.tsx
git commit -m "feat(desktop): flip agentSessionStarted on a discover-mode agent's first completed turn"
```

---

### Task 6: Thread `agentSessionStarted` from `Session` down to `usePtySession`

**Files:**
- Modify: `apps/desktop/src/components/Terminal.tsx`
- Modify: `apps/desktop/src/components/Terminal.test.tsx`
- Modify: `apps/desktop/src/components/SessionPane.tsx`
- Modify: `apps/desktop/src/components/SessionPane.test.tsx`

**Interfaces:**
- Consumes: `Session.agentSessionStarted` (Task 3), `Options.agentSessionStarted` (Task 4).
- Produces: `Terminal`'s `Props.agentSessionStarted?: boolean`, forwarded into its `usePtySession` call.

- [ ] **Step 1: Write the failing Terminal test**

In `apps/desktop/src/components/Terminal.test.tsx`, add near the existing `agentSession` prop-forwarding tests (around lines 343-353):

```ts
  it("forwards agentSessionStarted to usePtySession", () => {
    render(<Terminal {...baseProps} agentSessionStarted={true} />);
    expect(h.usePtySession).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ agentSessionStarted: true }));
  });
```

(Check `baseProps` in this file first — if it doesn't already spread cleanly with an added prop, no further change is needed since `agentSessionStarted` is optional.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- Terminal.test.tsx`
Expected: FAIL — `agentSessionStarted` isn't a recognized `Terminal` prop (TS error) and is never forwarded.

- [ ] **Step 3: Add the prop and forward it**

In `apps/desktop/src/components/Terminal.tsx`, add to `Props` (after `accountId?: string;`, line 60):

```ts
  /** Whether this pane's agent process has been launched at least once before —
   * see lib/usePtySession.ts's Options.agentSessionStarted. */
  agentSessionStarted?: boolean;
```

Add it to the destructured props (line 88, after `accountId`):

```ts
  { sessionId, ptyId, kind, watchSessionId, scrollbackId, workspaceId, command, args, cwd, env, agentId, remoteHost, statusPath, accountId, agentSessionStarted, fontSize, visible, rendererPool = DEFAULT_RENDERER_POOL, onExit, onEvent, onShortcut, onTitle, onCwdChange, onShellReady, onControlChange, onFirstSubmit },
```

Add it to the `usePtySession` call (line 385-397, after `accountId,`):

```ts
  usePtySession(ptyId, xtermRef, {
    command,
    args,
    cwd,
    env,
    workspaceId,
    scrollbackId,
    agentId,
    remoteHost,
    statusPath,
    accountId,
    agentSessionStarted,
    enabled: kind !== "watch",
    agentSession: kind === "agent",
    onFirstOutput: () => setConnecting(false),
    onExit: (code) => {
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- Terminal.test.tsx`
Expected: PASS

- [ ] **Step 5: Write the failing SessionPane test**

In `apps/desktop/src/components/SessionPane.test.tsx`, near the existing test at line 767-770 (`"forwards onFirstSubmit to Terminal"`), add:

```ts
describe("SessionPane agentSessionStarted", () => {
  it("forwards session.agentSessionStarted to Terminal", () => {
    render(<SessionPane {...baseProps} session={makeSession({ agentSessionStarted: true })} />);
    expect(Terminal).toHaveBeenCalledWith(expect.objectContaining({ agentSessionStarted: true }), undefined);
  });

  it("forwards undefined when the session has never started", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(Terminal).toHaveBeenCalledWith(expect.objectContaining({ agentSessionStarted: undefined }), undefined);
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- SessionPane.test.tsx`
Expected: FAIL — `Terminal` is never called with an `agentSessionStarted` key.

- [ ] **Step 7: Pass it through**

In `apps/desktop/src/components/SessionPane.tsx`, add to the `<Terminal ... />` call (after `accountId={accountId}`, line 436):

```tsx
              accountId={accountId}
              agentSessionStarted={session.agentSessionStarted}
```

(Read directly off the `session` prop already in scope — no new `SessionPane` prop needed, since `session` is already passed in full from `WorkspacePaneLayer.tsx`.)

- [ ] **Step 8: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- SessionPane.test.tsx`
Expected: PASS

- [ ] **Step 9: Typecheck**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: no errors

- [ ] **Step 10: Commit**

```bash
git add apps/desktop/src/components/Terminal.tsx apps/desktop/src/components/Terminal.test.tsx apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat(desktop): thread agentSessionStarted from Session down to usePtySession"
```

---

### Task 7: Manual verification + docs

**Files:**
- Modify: `docs/architecture.md`
- Modify: `docs/development.md`

**Interfaces:** none (docs + manual verification only).

- [ ] **Step 1: Full test suite**

Run: `pnpm -r typecheck && pnpm -r test`
Expected: all green (confirms Tasks 1-6 compose correctly across the whole repo, not just per-file).

Run: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml`
Expected: all green.

- [ ] **Step 2: Manual verification**

Pi is already installed on this machine (`npm install -g --ignore-scripts @earendil-works/pi-coding-agent`, done during design). With the app running (`pnpm tauri:dev` from `apps/desktop/`):

1. Create a new workspace pointed at a scratch folder, select **Pi Coding Agent** as the agent, launch it.
2. Send Pi one message and let it respond.
3. Close the pane, then relaunch a new Pi session in the same workspace/folder.
4. Confirm the same conversation resumes (Pi's own `/session` info, or its printed context, should reflect the prior exchange — not a blank slate).
5. Inspect `~/.pi/agent/sessions/` (`ls "$env:USERPROFILE\.pi\agent\sessions"` in PowerShell) to confirm the directory name matches the `--C--Users-...--` encoding this plan implements.

If step 4 doesn't resume correctly, check (in order): whether `discover_pi_session` returned a value (add a temporary `console.log` in `usePtySession.ts`'s discovery block), whether the directory name Rust computed matches what's actually on disk, and whether `agentSessionStarted` was actually persisted true after the first turn (`workspaces.json` in the app's config dir).

- [ ] **Step 3: Update docs**

In `docs/architecture.md`, find the section describing agent invocation/capability flags (added when OpenCode/Codex were wired in) and add a short paragraph:

```markdown
Pi (pi.dev) resumes sessions differently from Claude: instead of Atelier
pre-assigning a session id (`AgentCapabilities.supportsSessionResume` +
`ClaudeSessionArg`), Pi mints its own id and only exposes a resume flag for
an *existing* session. `AgentCapabilities.discoverSessionFlag` marks this
mode; the actual id is discovered by reading Pi's own session directory
(`commands/pi_session.rs`'s `discover_pi_session`, picking the newest file by
modified time) right before spawn, inside `usePtySession.ts`'s async launch
effect — not inside `buildCommand`, which stays synchronous. Local only;
remote (SSH) Pi sessions always start fresh.
```

In `docs/development.md`, find the "how to add agents" section and add a note:

```markdown
If a new agent mints its own session id (rather than accepting one Atelier
assigns, like Claude's `--session-id`), it needs `discoverSessionFlag` and a
Rust-side discovery command instead of `supportsSessionResume` — see Pi's
integration (`commands/pi_session.rs`, `usePtySession.ts`'s discovery step)
for the pattern.
```

- [ ] **Step 4: Commit**

```bash
git add docs/architecture.md docs/development.md
git commit -m "docs: document Pi's discover-mode session resume"
```
