# Add Pi (pi.dev) as a selectable agent

## Goal

Add [Pi](https://pi.dev/) (`@earendil-works/pi-coding-agent`, CLI binary `pi`)
as a third launchable agent alongside Claude Code and OpenCode, following the
capability-flag pattern established for OpenCode/Codex
(`docs/superpowers/specs/2026-07-08-provider-abstraction-opencode-design.md`).
Pi is provider-agnostic (BYOK across 20+ LLM providers) and open-source
(MIT), but for Atelier's purposes it's just another PTY-hosted CLI agent.

Verified directly against Pi's installed source
(`@earendil-works/pi-coding-agent@0.80.10`, `dist/core/session-manager.js`),
not docs alone, since Pi's own README doesn't document Windows path handling:

- `--model <pattern>` is a real, working flag (model selection).
- Pi has no plan/restricted mode (deliberately omitted per its own docs).
- Pi cannot be told to adopt a pre-chosen session id (unlike Claude's
  `--session-id`). It always mints its own (`uuidv7()`,
  `session-manager.js:12-13`). `--session <path|id>` only resumes an
  *existing* session.
- Session files live at
  `~/.pi/agent/sessions/--<encoded-cwd>--/<iso-timestamp>_<uuid>.jsonl`. The
  encoding (`session-manager.js:242-246`) is
  `resolvedCwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")` — confirmed to
  produce `--C--Users-darka-projects-foo--` for a Windows path
  `C:\Users\darka\projects\foo`. Pi's own `SessionManager.listSessions`
  already resolves "the current session for a cwd" by sorting that
  directory's files by `modified.getTime()` descending
  (`session-manager.js:1210`) — the design below reuses that exact rule
  rather than inventing a new one.
- A session's file path is fixed in memory when the session starts, but only
  physically appears on disk once the session is flushed (first message
  exchanged). A pane relaunched before any message was ever sent to Pi will
  find no session file — this is an accepted, low-frequency edge case (see
  Non-goals).

## 1. Agent entry

`apps/desktop/src/lib/agents.ts`:

```ts
export type AgentId = "claude" | "opencode" | "codex" | "pi";
```

```ts
pi: {
  label: "Pi Coding Agent",
  command: "pwsh.exe",
  args: ["-NoLogo", "-NoProfile", "-Command", "pi"],
  capabilities: {
    supportsModel: true,
    supportsPlanMode: false,
    supportsScreenClassifyFallback: false, // Pi's TUI chrome unverified — conservative default, same as codex
    supportsSessionResume: false, // Claude-only meaning (pre-assigned id via --session-id/--resume) doesn't apply to Pi
    discoverSessionFlag: "--session", // see §2 — resolved at spawn time, not baked into buildCommand
  },
},
```

`AgentCapabilities` gains one new optional field:
`discoverSessionFlag?: string` — set only for agents whose session id must be
*discovered* after the fact rather than pre-assigned by Atelier. `undefined`
for `claude`/`opencode`/`codex`.

## 2. Session-arg resolution stays split by mechanism (no shared abstraction)

Initial design assumed `buildSessionArgs`/`buildCommand` could grow a second,
generalized session-id parameter. Investigating the actual call path
(`resolveSessionCommand.ts` → `WorkspacePaneLayer.tsx`, both synchronous,
render-time) showed that doesn't fit: `buildCommand` is a **pure, synchronous**
function invoked during render, whereas resolving Pi's id requires an async
filesystem read (`discover_pi_session`, a Tauri `invoke`). Forcing that
into `buildCommand` would make render-time command resolution async — a much
bigger, invasive change than this task calls for.

`apps/desktop/src/lib/usePtySession.ts`'s launch effect is **already async**
and already awaits comparable pre-spawn steps in sequence
(`ensure_status_integration`, `activateLocalAccount`/`activateRemoteAccount`,
`statusTransport.startLocal`) before calling `tauriTransport.start(...)`. Pi's
discovery step belongs there, as one more optional await in that same chain —
**not** inside `buildCommand`. `buildCommand`/`buildSessionArgs`/
`ClaudeSessionArg`/`resolveClaudeSessionArg` are **unmodified** by this
design; Claude's resume path stays exactly as-is.

Concretely, in `usePtySession.ts`, right before the `tauriTransport.start`
call (after the `attached` early-return, so this only runs on a genuine fresh
spawn, never a reattach):

```ts
let args = options.args;
const discoverFlag = AGENTS[options.agentId]?.capabilities.discoverSessionFlag;
if (discoverFlag && options.agentSessionStarted && options.cwd) {
  const discovered = await invoke<string | null>("discover_pi_session", { cwd: options.cwd });
  if (disposed) return;
  if (discovered) args = [...args, discoverFlag, discovered];
}
```

`Options` gains `agentSessionStarted?: boolean`, passed in from
`WorkspacePaneLayer.tsx` as `session.agentSessionStarted` (see §4) — mirrors
how `options.agentSession`/`options.accountId` are already passed down from
the same call site. `false`/`undefined` (first-ever launch for this pane) skips
discovery entirely, matching Pi's own behavior of minting a fresh id when none
is given.

## 3. Session discovery (new, local-only)

New Rust module `apps/desktop/src-tauri/src/commands/pi_session.rs`:

```rust
#[tauri::command]
pub fn discover_pi_session(cwd: String) -> Option<String>
```

- Computes `~/.pi/agent/sessions/--<encoded-cwd>--/` using the confirmed
  encoding rule above (strip one leading `/` or `\`, replace all `/`, `\`,
  `:` with `-`, wrap in `--...--`).
- Reads the directory (`std::fs::read_dir`); if it doesn't exist, returns
  `None`.
- Picks the entry with the latest modified time (`metadata().modified()`),
  matching Pi's own resolution rule.
- Parses the id as the substring after the last `_` and before `.jsonl`; if
  no file parses cleanly, returns `None`.

Registered via `tauri::generate_handler![...]` in `lib.rs` alongside the
existing pty/ssh/fs commands.

## 4. Data flow

- `Session` (`workspaceTypes.ts`) gains `agentSessionStarted?: boolean` —
  generic and agent-agnostic (unlike `claudeSessionId`/`claudeSessionStarted`,
  which stay Claude-specific), flipped true after an agent pane's first-ever
  launch. Only meaningful for agents with `discoverSessionFlag` set (Pi,
  today) — read by `usePtySession.ts` (§2), not by `buildCommand`.
- New store action `markAgentSessionStarted(workspaceId, sessionId)`,
  parallel to `markClaudeSessionStarted` (same shape, same
  persist-immediately/no-op-if-already-true behavior). `WorkspacePaneLayer.tsx`
  wires it through the existing `onFirstSubmit` prop (the same first-completed-turn
  signal that already drives `markClaudeSessionStarted`) — both actions are
  called from that one callback; each is a no-op for sessions the other
  doesn't apply to.
- `resetSession` clears `agentSessionStarted` alongside its existing
  `claudeSessionId` rotation — "reset" means a fresh conversation for any
  agent.
- `sessionRestore.ts`: `RestorableNode` gains `agentSessionStarted?`, carried
  through `nodeToBlueprint`/`blueprintToNode` **verbatim** (not regenerated —
  there's no id to backfill, only a boolean), same as `claudeSessionStarted`.
- `WorkspacePaneLayer.tsx` passes `session.agentSessionStarted` down to
  `SessionPane`/`Terminal`/`usePtySession` as a new prop, mirroring how
  `accountId`/`agentId` are already passed at that same call site. The actual
  `discover_pi_session` call and flag-splicing happen inside
  `usePtySession.ts`'s launch effect (§2), not here — this component only
  threads the boolean through.

## 5. Non-goals

- **Remote (SSH) Pi session resume.** Discovery would need the *remote*
  machine's home dir and OS (Linux/macOS home layout, differing shell
  quoting) resolved before every relaunch — meaningfully more complexity
  than this pass warrants. Pi still works as a remote agent; it just always
  starts a fresh conversation over SSH, matching OpenCode/Codex's current
  remote behavior.
- **Pi status hooks** (started/done/blocked lifecycle, mirroring
  `JsonHookConfig`/`JsPluginConfig`). Pi's own extension system could
  support this (a JS extension analogous to OpenCode's plugin family), but
  it's a distinct feature this task didn't ask for. `supportsScreenClassifyFallback: false`
  means Pi panes get only the generic "working" status from first output to
  process exit until/unless that's built.
- **Auto-recovery when discovery finds a stale/corrupted session file.** If
  `--session <id>` fails for any reason, Pi errors in the terminal same as
  Claude's `--resume` failure mode; the user's existing "reset session"
  action is the escape hatch (same accepted limitation as Claude's resume
  design).
- **Cross-machine resume** — not applicable; local-only per above.

## 6. Testing

- `agents.test.ts`: new `describe("pi agent")` block, same shape as the
  existing `opencode`/`codex` blocks — bare local launch, `--model` flag
  composes, plan-mode silently dropped, remote launches through the same ssh
  path. `buildCommand`/`buildSessionArgs` themselves are untouched, so no new
  cases there beyond the `pi` entry's own tests.
- `usePtySession.test.tsx`: a fresh (non-attached) launch for an agent whose
  capabilities have `discoverSessionFlag` set and `agentSessionStarted: true`
  calls `invoke("discover_pi_session", { cwd })` before `pty_start`, and the
  resolved id is appended to the spawned args as `[discoverFlag, id]`; a
  `null` result leaves args unchanged; `agentSessionStarted: false`/`undefined`
  skips the `invoke` call entirely; an agent with no `discoverSessionFlag`
  (Claude, opencode, codex) never calls it regardless of `agentSessionStarted`.
- `pi_session.rs`: unit tests for the path-encoding function against the
  confirmed Windows transform (`C:\Users\x\y` → `--C--Users-x-y--`) and a
  Unix-style path; filename→uuid parsing against realistic filenames
  (including a directory with multiple files, asserting the newest-by-mtime
  one wins); missing directory → `None`.
- `workspaces.test.ts`: `markAgentSessionStarted` action (sets true, no-op if
  already true, persists); `resetSession` clears `agentSessionStarted`.
- `sessionRestore.test.ts`: round-trip preserves `agentSessionStarted`
  unchanged (not regenerated) through `toBlueprint`/`rehydrate`.
- Manual: install Pi locally (already done on this machine for this design
  — `npm install -g --ignore-scripts @earendil-works/pi-coding-agent`),
  launch a Pi workspace pane, send one message, close and relaunch the pane,
  confirm the same conversation resumes (`--session <id>` observed in the
  actual spawned command).

## 7. Docs

Update `docs/architecture.md` (agent invocation section) and
`docs/development.md` (how to add agents) to mention the
`discoverSessionFlag` capability and why it's resolved in `usePtySession.ts`
rather than `buildCommand`, alongside the existing capability-flag
description.
