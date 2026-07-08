# Provider abstraction runtime + OpenCode wiring

Status: draft, pending user review
Epic: #78 [Epic] 5.0.0 — Provider abstraction
Resolves: #74 (PTY vs SDK), #75 (tool calls: normalize vs pass-through), #77 (which second provider)
Covers (largely as verification, not new build): #71, #72, #73
Defers: #76 (cost/latency in UI)

## Goal

Add OpenCode as a second launchable agent alongside Claude Code, without tying
Atelier to any centralized backend runtime. Agents stay PTY-spawned processes
(local or over SSH), same as today — the "abstraction" is a capability-aware
`AGENTS` map and a status-integration layer that can target a JSON-hook-array
harness (Claude, Codex, ...) or a JS-plugin harness (OpenCode, ...) without
per-agent bespoke code.

## Non-goals

- Centralizing agent execution in `apps/backend` (rejected — agents keep
  running as PTY processes spawned by the Tauri/Rust side, matching the
  current 1.x architecture; centralizing execution is 2.0.0+/3.0.0+ territory
  and out of scope here).
- Cost/latency awareness in the UI (#76) — no cost signal exists at the PTY
  level for either agent; deferred.
- Wiring up Codex (or any third agent) — the installer design is shaped so
  adding one later is pure per-agent data, but only OpenCode is wired in this
  pass.
- Structured/normalized tool-call events — Atelier stays at the terminal
  level; tool calls are rendered TUI output, never parsed into a structured
  model (that only mattered for the cancelled Structured Agent Session epic,
  #40).

## 1. Agent capability model

`apps/desktop/src/lib/agents.ts` currently hardcodes `AgentId = "claude"` and
a flat `{ label, command, args }` shape. Generalize:

```ts
export type AgentId = "claude" | "opencode";

export type AgentCapabilities = {
  supportsModel: boolean;     // CLI accepts a --model-style flag
  supportsPlanMode: boolean;  // CLI has a restrict-to-plan/read-only mode
};

export type StatusIntegration =
  | { kind: "json-hooks"; path: string; doneEvent: string; blockedEvent: string; matcher?: string }
  | { kind: "js-plugin"; dir: string; doneEvent: string; blockedEvent: string };

export const AGENTS: Record<AgentId, {
  label: string;
  command: string;
  args: string[];
  capabilities: AgentCapabilities;
  statusIntegration: StatusIntegration;
}> = {
  claude: {
    label: "Claude Code",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "claude"],
    capabilities: { supportsModel: true, supportsPlanMode: true },
    statusIntegration: {
      kind: "json-hooks",
      path: "~/.claude/settings.json",
      doneEvent: "Stop",
      blockedEvent: "Notification",
      matcher: "permission_prompt",
    },
  },
  opencode: {
    label: "OpenCode",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "opencode tui"],
    capabilities: { supportsModel: true, supportsPlanMode: false },
    statusIntegration: {
      kind: "js-plugin",
      dir: "~/.config/opencode/plugins",
      doneEvent: "session.idle",
      blockedEvent: "permission.asked",
    },
  },
};
```

`buildLaunchArgs` becomes capability-aware instead of Claude-only: it emits
`--model` for any agent with `supportsModel`, and only emits a plan/restricted
flag for agents with `supportsPlanMode` (only Claude, today). `buildCommand`'s
local-pwsh / remote-SSH branching stays structurally unchanged — OpenCode
launches as `opencode tui --model <provider/model> --prompt "..."`, through
the same two paths Claude already uses (`agentCmd` becomes `opencode tui`
instead of `claude`).

This resolves **#74** (PTY, not SDK — confirmed by what's already built) and
**#77** (second provider = OpenCode).

## 2. Status integration: two reusable installer families

Claude's deterministic status today comes from `status_hooks.rs` merging
hook entries into `~/.claude/settings.json`. Researched OpenCode and Codex's
own extension mechanisms before designing further:

- **OpenCode**: has a JS plugin system (`.opencode/plugins/*.js`, auto-loaded
  at startup) with a `session.idle` event ("agent finished responding") and a
  `permission.asked` event — direct analogs of Claude's `Stop` and
  `Notification(permission_prompt)` hooks.
- **Codex** (researched for design future-proofing, not implemented this
  pass): hooks are structurally the *same JSON hook-array shape* as Claude's
  (`{"hooks": {"EventName": [{"matcher":..., "hooks":[{"type":"command",
  "command":...}]}]}}`), just a different file (`~/.codex/hooks.json`) and
  event names (`Stop`, `PermissionRequest`).

Neither Atelier nor any provider needs a `UserPromptSubmit`-equivalent hook:
the "started"/working transition is already driven by terminal keystroke
detection in `usePtySession.ts` (fires on `\r` in `term.onData`), independent
of any provider's hook system.

This means the installer generalizes into two reusable families, not
per-agent bespoke code:

**Family 1 — JSON hook-array** (`json-hooks`, used by Claude today, Codex if
added later): `merge_status_hooks`/`unmerge_status_hooks`/`hook_command` in
`status_hooks.rs` already do the right thing structurally — parameterize them
by `path` + `doneEvent`/`blockedEvent`/`matcher` (from `StatusIntegration`)
instead of hardcoding Claude's values. Same merge code, same idempotency
guarantees, same existing Rust unit tests (parameterized over the new
struct). Adding Codex later is a ~5-line `AGENTS` entry, no new Rust logic.

**Family 2 — JS plugin** (`js-plugin`, used by OpenCode today): a shared
plugin template, parameterized by `doneEvent`/`blockedEvent` and target
directory:

```js
export const AtelierStatus = async () => ({
  event: async ({ event }) => {
    const f = process.env.ATELIER_STATUS_FILE;
    if (!f) return;
    if (event.type === "{{doneEvent}}") appendLine(f, "done");
    if (event.type === "{{blockedEvent}}") appendLine(f, "blocked");
  },
});
```

Installed to `~/.config/opencode/plugins/atelier-status.js` (global —
one install covers every OpenCode project on the machine, keeps the
installer's signature `(agentId, host)` identical to Claude's home-relative
install with no workspace-folder threading needed; works transparently over
SSH via the existing `write_remote_file` helper) via a new
`install_status_plugin_js(dir, doneEvent, blockedEvent)` Rust function
alongside the JSON-hook installer.

Both families write the **same JSONL wire format** Claude's hooks already
produce (`{"ts":...,"event":"done"|"blocked"}`), so `statusTransport` and
`usePtySession` need zero changes to consume either.

`install_status_hooks`/`uninstall_status_hooks` Tauri commands are renamed
`ensure_status_integration(agentId, host)` / `remove_status_integration`,
dispatching to whichever family the agent's `statusIntegration.kind` selects.

### Auto-install, both agents, no manual toggle

`ensure_status_integration` is called automatically and idempotently right
before `pty_start` in `usePtySession.ts`, for both local and remote hosts,
for both agents. The Settings screen's "Enable deterministic status"
`ToggleRow` and the `deterministicStatus`/`statusHooks` settings fields are
removed entirely — status integration is no longer an opt-in the user manages
by hand, for either agent. This is an intentional behavior change to existing
Claude Code usage, requested explicitly.

## 3. Fallback classification

`classifyScreen.ts` stays Claude-only — it's tuned to Claude's exact TUI
chrome (spinner glyphs, prompt-box shape, exact wording) and would misclassify
OpenCode's differently-rendered TUI. Since status integration is now always
auto-installed, the non-deterministic `classifyScreen` path only matters if
install fails for some reason. In that case OpenCode sessions fall back to a
generic minimal status: "working" from first output until process exit, no
blocked/done granularity. `usePtySession`'s existing `options.deterministic`
flag models this per-session; it's `true` whenever install succeeds,
regardless of agent.

`remove_status_integration` stops being user-triggered (no toggle to drive
it) but is kept as an internal command/test helper — nothing currently calls
it in the auto-install flow, since installed hooks/plugins are left in place
permanently, matching how Claude's hooks already behave today once installed.

## 4. UI touch points

- `LaunchControls.tsx` reads `AGENTS[agentId].capabilities` and hides the Plan
  Mode toggle when `supportsPlanMode` is false (OpenCode today).
- `NewWorkspacePage.tsx`, `WorkspaceContextMenu.tsx`, `SettingsScreen.tsx`'s
  default-agent picker, and `CommandPalette.tsx` already iterate
  `Object.entries(AGENTS)` generically — **#73 (per-workspace provider
  selection) needs no new UI work**; it falls out of adding the `opencode`
  entry. This pass includes a verification task (manual + a
  `WorkspaceContextMenu` test asserting both agents render) rather than new
  build-out.
- Settings screen: remove the "Enable deterministic status" `ToggleRow` and
  its handler (`onToggleDeterministic`), per the auto-install decision above.

## 5. Testing

- `agents.test.ts`: capability-aware `buildLaunchArgs`/`buildCommand`
  branches for `opencode`, local + remote, including the plan-mode flag being
  omitted.
- `status_hooks.rs` tests: parameterized over `StatusIntegration` variants —
  existing Claude-shaped tests keep passing unchanged; new tests cover the
  `js-plugin` family's merge/unmerge (idempotency, preserves any
  user-authored plugin content already in the directory, same spirit as
  Claude's "preserves user hooks" test).
- `LaunchControls.test.tsx`: Plan Mode control hidden for `opencode`.
- `usePtySession.test.tsx`: `ensure_status_integration` is invoked before
  `pty_start`, for both agents, both local and remote.
- `WorkspaceContextMenu.test.tsx` (or equivalent): both agents appear as
  selectable options.
- Manual: launch an OpenCode workspace against
  `darkanakin41.local.darkanakin41.com` over the existing SSH remote-host
  path; confirm `.opencode/plugins/atelier-status.js` lands on that host, and
  status transitions (working → blocked on a permission prompt → done)
  render correctly in the sidebar.

## 6. Docs

Update `docs/architecture.md` (agent invocation section) and
`docs/development.md` (how to add agents) to describe the capability-flag +
status-integration-family pattern, replacing the current Claude-only
description.
