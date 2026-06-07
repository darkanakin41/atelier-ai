# Deterministic agent status via Claude Code hooks

**Issue:** [#31](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/31) — Deterministic agent status via Claude Code hooks → per-session status file (side-channel)
**Date:** 2026-06-07
**Status:** Approved (design)

## Problem

Atelier infers an agent session's status (`working` / `blocked` / `done`) by scraping the
rendered terminal screen (`classifyScreen`, #27). That works but is **string-dependent**:
it keys off Claude Code's exact TUI text, so it breaks on version, locale, or theme changes.

The goal is to derive status from **deterministic lifecycle signals** instead. Claude Code
exposes stable lifecycle **hooks**; this design wires those hooks to a per-session status
file that Atelier observes, and keeps `classifyScreen` as the fallback when hooks are not
installed.

A prior approach (#24, OSC 133/777 in the PTY) was rejected: hook stdout never reaches the
parent PTY, and the sanctioned `terminalSequence` field excludes those OSC codes.

## Verified Claude Code hook semantics

Confirmed against the official hooks reference (docs.claude.com/en/docs/claude-code/hooks):

| Hook | Fires | Maps to |
| --- | --- | --- |
| `UserPromptSubmit` | when the user submits a prompt, before processing | `started` (working) |
| `Stop` | once per turn, when the **main** agent finishes responding | `done` |
| `Notification` (matcher `permission_prompt`) | when Claude needs permission to use a tool | `blocked` |

Key facts the design relies on:

- **`Stop` is main-agent only.** Subagent completion fires the separate `SubagentStop`, so a
  `Stop` hook with no matcher will not false-trigger `done` on subagent turns.
- **`Notification` matches on type.** `matcher: "permission_prompt"` fires exactly on
  permission requests — no message parsing. `idle_prompt` (the "Claude is waiting" idle nudge)
  is intentionally **not** mapped; `Stop` already covers turn-end.
- **Env inheritance.** Hook command processes are spawned by `claude` and inherit its
  environment, so an `ATELIER_STATUS_FILE` set when launching `claude` is visible to the hook.
- **Each event registers separately**, so a hook command can hardcode its event string — no
  stdin JSON parsing required.
- **Windows shell.** A command hook may set `"shell": "powershell"`; Claude Code spawns
  PowerShell directly (auto-detects `pwsh.exe`, falls back to `powershell.exe`). Remote (Linux)
  hooks use the default `sh`.

## Non-goals

- Replacing `classifyScreen` — it stays as the fallback for sessions/targets without hooks.
- Mapping every hook event — only the three above. `idle_prompt`, `SubagentStop`, tool hooks,
  etc. are out of scope.
- Agent-driven control of Atelier. This is the agent **reporting its own status outward**
  (observation), never the agent driving Atelier. Status flows agent → file → Atelier, one way.
  No Atelier behavior is exposed to the agent.

## Architecture

Five independently-testable layers. The frontend's existing status pipeline
(`onEvent` → `applySessionEvent` → `reduceStatus`) is unchanged; this feature is a new
**event source** feeding the same `SessionEvent` model, plus install/teardown plumbing.

### Layer 1 — Hook install (opt-in, global, env-gated)

New Rust commands, modeled on `commands/skills.rs`:

- `install_status_hooks(target)` / `uninstall_status_hooks(target)` where `target` is `local`
  or a remote host alias.
- **Local** edits `~/.claude/settings.json`; **remote** edits the remote `~/.claude/settings.json`
  over SFTP. The existing remote-fs commands (`read_remote_file`) are read-only, so remote
  install requires a new remote **write** command (SFTP `put`) reusing the same SSH connection
  mechanism — this is a known implementation task, not an existing capability.
- Installs three hook entries (see mapping table). Commands are **env-gated** and **hardcode
  their event**:
  - Local (PowerShell): `"shell": "powershell"`, command roughly
    `if ($env:ATELIER_STATUS_FILE) { Add-Content -LiteralPath $env:ATELIER_STATUS_FILE -Value ('{"ts":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',"event":"done"}') }`
  - Remote (sh): `[ -n "$ATELIER_STATUS_FILE" ] && printf '{"ts":%s,"event":"done"}\n' "$(date +%s%3N)" >> "$ATELIER_STATUS_FILE"`
- **Non-destructive merge.** The settings-JSON merge/unmerge is a **pure function** wrapping the
  IO: parse JSON, append only our entries (each tagged with a sentinel marker so uninstall
  removes exactly ours), idempotent (never double-add). User-authored hooks are preserved.
- Install state per target is persisted in settings so the rest of the system knows whether a
  given session can rely on hooks.

### Layer 2 — Per-session status file + env injection

- Atelier mints a status-file path per session:
  - **Local:** app-cache dir, `…/status/<sessionId>.jsonl`.
  - **Remote:** `$HOME/.atelier/status/<sessionId>.jsonl` (expanded on the remote host).
- **Local injection:** `usePtySession` adds `ATELIER_STATUS_FILE=<path>` to the env passed to
  `pty_start`.
- **Remote injection:** thread the path into `buildCommand` so the remote bash script becomes
  `export ATELIER_STATUS_FILE='<path>'; mkdir -p '<dir>'; cd '<folder>' && exec claude`.
  This avoids any dependency on sshd `AcceptEnv`/`SetEnv`.

### Layer 3 — Status source → `SessionEvent`

- The hook appends JSONL lines `{ts, event}`. A reader parses **appended** lines with
  `serde_json` (not regex), maps `working|done|blocked` to a `SessionEvent`, and emits a Tauri
  `status-event { id, event }`.
- **Local:** a `notify` file watcher (same crate/pattern as `watcher.rs`) on the status file.
- **Remote:** a poller that SFTP-reads the file every **1 s**, tracking a byte offset so only
  new lines are processed.
- The frontend subscribes to `status-event`, filters by session id, and calls the existing
  `onEvent(event)`. No change to `reduceStatus` / `aggregateStatus`.

### Layer 4 — Fallback gating

- When hooks are installed for the session's target, the session uses the Layer 3 source and
  **skips `classifyScreen`** (hard switch — no dueling sources, less CPU).
- Otherwise the session falls back to `classifyScreen` exactly as today.
- The gate reads the per-target install state from Layer 1.

### Layer 5 — UI + cleanup

- **Settings** gains a toggle: "Deterministic agent status (Claude Code hooks)". Enabling it
  installs the local hooks immediately; remote hosts get the hooks installed lazily on the
  first remote launch while the toggle is on. The toggle reflects current install state.
- **Cleanup:** on session end, stop the watcher/poller and best-effort delete the status file.
  On uninstall, restore `settings.json` (remove only the tagged entries).

## Data flow

```
launch session
  └─ Atelier sets ATELIER_STATUS_FILE (local: child env · remote: export in ssh script)
  └─ Atelier starts a status source for the file (local: notify watcher · remote: 1s SFTP poll)

agent runs
  UserPromptSubmit hook → append {event:"working"}  ┐
  Notification(permission_prompt) → {event:"blocked"} ├─ status source parses new line
  Stop hook → append {event:"done"}                  ┘   → emits status-event {id,event}
                                                          → onEvent → applySessionEvent → reduceStatus

session ends → stop source, delete status file
```

## Testing

- **Settings JSON merge/unmerge** (pure) — install adds exactly our tagged entries to existing
  settings; idempotent; uninstall removes only ours and preserves user hooks; round-trips.
- **Status-line parse → event mapping** (pure) — valid lines map to the right `SessionEvent`;
  malformed/partial lines are ignored; only newly-appended lines are emitted.
- **Fallback gate** — `classifyScreen` runs iff hooks are not installed for the target.
- **`usePtySession`** — `ATELIER_STATUS_FILE` is injected into the launch env (local) when the
  feature is enabled; a `status-event` for the session's id drives `onEvent`; cross-id events
  are ignored.
- **`buildCommand`** — remote command exports `ATELIER_STATUS_FILE` and `mkdir -p`s its dir.
- Rust command tests for the merge helper and the JSONL offset reader.
- `reduceStatus` / `aggregateStatus` are already covered and unchanged.

## Open decisions (resolved defaults)

- **(A)** Status file lives in app-cache (local) / `$HOME/.atelier` (remote), not inside the repo.
- **(B)** Remote poll cadence: 1 s.
- **(C)** When hooks are installed, it is a hard switch off `classifyScreen` (not both sources).

## References

- Supersedes #24 (OSC approach infeasible). Builds on #1 (status model), #27 (`classifyScreen`),
  #22 (raw-byte PTY).
- `apps/desktop/src/lib/sessionStatus.ts` — `reduceStatus`, `SessionEvent`, `aggregateStatus`.
- `apps/desktop/src/lib/usePtySession.ts` — session lifecycle + `onEvent` plumbing.
- `apps/desktop/src/lib/agents.ts` — `buildCommand` (local + SSH).
- `apps/desktop/src-tauri/src/commands/watcher.rs` — `notify` watcher pattern.
- `apps/desktop/src-tauri/src/commands/skills.rs` — install/local+remote pattern to mirror.
