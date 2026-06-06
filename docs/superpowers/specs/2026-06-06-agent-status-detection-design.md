# Semantic agent status detection — design

> Issue: [#1](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/1) · Date: 2026-06-06 · Status: approved, pre-implementation

## Goal

Give each session a semantic agent state — `blocked / working / done / idle` (plus `exited`) — and surface an aggregated state per workspace in the Sidebar, so the user can run multiple agents and tell at a glance which one needs them.

Inspired by [herdr](https://github.com/ogulcancelik/herdr)'s four-state model. This is a **full rework** of Atelier's current 3-state model (`running / waiting / exited`), not an additive patch — but it reuses the existing, tested blocked-detection matcher.

## Current state (what exists today)

- `Session.status: "running" | "waiting" | "exited"` in `store/workspaces.ts`.
- `claudePatterns.ts#isWaitingForInput()` detects `[y/n]`, numbered menus, and the `❯` selection cursor (ANSI-stripped). Tested.
- `usePtySession.ts` calls `onWaiting` (→ `markWaiting`) on a blocked pattern with a 3 s interaction cooldown, and `onInteract` (→ `markRunning`) on keystrokes.
- `StatusDot` atom renders `running / waiting / idle / exited`.
- `Sidebar` / `WorkspaceRow` / `WorkspaceAvatar` derive ad-hoc `running` (session count > 0) and `waiting` (any session waiting) booleans.

## Target state model

Five states. The four herdr states plus `exited` (Atelier's PTYs terminate; herdr keeps a server alive, we do not).

| State | Meaning | Cue |
|---|---|---|
| `blocked` | awaiting user input / approval | amber, pulsing (most urgent) |
| `working` | actively generating | green (`--pulse`), pulsing |
| `done` | turn finished, **unseen** | solid blue |
| `idle` | done **and seen** | dim grey |
| `exited` | process ended | dim red |

### Transitions

Events: `started`, `output(chunk)`, `quiescent`, `submitted`, `focused`, `exited`.

| From | Event | To |
|---|---|---|
| — | `started` | `working` |
| any non-exited | `output` matching `isWaitingForInput` | `blocked` |
| any non-exited | `output` matching `isIdlePrompt` | `done` (fast path) |
| `working` | `quiescent` (silent ≥ `QUIESCENCE_MS`, not blocked) | `done` |
| any non-exited | `submitted` (Enter) | `working` |
| `done` | `focused` | `idle` |
| any | `exited` | `exited` |

Notes:
- `QUIESCENCE_MS` = 1200 ms (tunable constant).
- A non-Enter keystroke is **not** an event — the user may type while `idle` without flipping state. Only Enter produces `submitted`.
- If a pane already has focus when `done` would fire, the subsequent/contemporaneous `focused` resolves it straight to `idle` — `done` never visibly sticks for a pane you are watching.
- **Shell sessions (`kind: "terminal"`) do not run the agent machine.** A normal shell going quiet is not "done". Terminals use only `working` (alive) and `exited`. The reducer is given `kind` and short-circuits non-agent sessions.

### Workspace aggregation

The Sidebar shows one row per workspace. `aggregateStatus(sessions[])` collapses session states by **highest-attention-wins** priority:

```
blocked > done > working > idle
```

(`exited` sessions are ignored unless all sessions are exited, in which case the workspace reads `exited`.) This guarantees a blocked session is never hidden behind a working one.

## Architecture

Isolated, independently testable units:

### `lib/claudePatterns.ts` (extend)
- Keep `isWaitingForInput(chunk)`.
- Add `isIdlePrompt(chunk)` — matches Claude Code's empty input box / "ready" frame, ANSI-stripped. Pure, fully branch-tested. If a robust pattern proves too fragile, the fast path is optional — the quiescence timer still drives `done` on its own.

### `lib/sessionStatus.ts` (new)
- `export type SessionStatus = "blocked" | "working" | "done" | "idle" | "exited"`.
- `export type SessionEvent = "started" | "blocked" | "working" | "done" | "submitted" | "focused" | "exited"` — **semantic** events, not raw output. The matchers and quiescence timer run in `usePtySession` and translate raw chunks into these events (`isWaitingForInput` → `blocked`, `isIdlePrompt`/timer → `done`, Enter → `submitted`). The reducer never sees a PTY chunk.
- `export function reduceStatus(current: SessionStatus, event: SessionEvent, kind: Session["kind"]): SessionStatus` — implements the transition table; short-circuits non-agent (`terminal`) sessions to `working`/`exited` only.
- `export function aggregateStatus(sessions: { status: SessionStatus; kind: Session["kind"] }[]): SessionStatus`.
- Pure — no I/O, no timers. The single source of truth for transition logic.

### `lib/usePtySession.ts` (rework)
- Owns the only side effect: the **quiescence timer**. Reset on every output chunk while the session is `working`; on expiry emit a `done` event (unless currently `blocked`).
- Runs the matchers on each chunk: `isWaitingForInput` → `blocked` event; `isIdlePrompt` → `done` event (cancels the timer).
- On terminal `onData` Enter → `submitted` event.
- Replaces the `onWaiting`/`onInteract` callback pair with a single `onStatus(event)` callback (or `onEvent`), keeping the hook dumb — it reports events, the store reduces them.

### `store/workspaces.ts` (rework)
- Widen `Session.status` to `SessionStatus`.
- Replace `markWaiting` / `markRunning` with `applySessionEvent(workspaceId, sessionId, event)`, which runs `reduceStatus` and writes the result. Keep `markExited` (it maps to the `exited` event) or fold it in — implementation detail for the plan.
- `makeSession` initial status becomes `working`.

### UI
- `StatusDot` (atom) — extend the `Status` union to the five states with the cues above.
- `WorkspaceAvatar` / `WorkspaceRow` / `Sidebar` — consume `aggregateStatus()` instead of the ad-hoc `running`/`waiting` booleans. The `!` urgency badge maps to `blocked`; a new subtle cue marks `done`.
- `SessionPane` — emit a `focused` event on click/focus (this is the `done → idle` "seen" trigger).
- Audit other `StatusDot` consumers (e.g. `CommandPaletteWorkspaceItem`, which passes `running ? "running" : "idle"`) and map them onto the new union.

## Color tokens

`blocked` → `--amber` (existing). `working` → `--pulse` (existing). `idle` → muted. `exited` → destructive (existing). `done` needs a **blue** token — reuse an existing info/blue CSS var if present, otherwise add one. Finalize during implementation.

## Testing

Per project testing rules:
- `sessionStatus.ts` — every transition in the table, the shell-session short-circuit, and `aggregateStatus` priority (including all-exited and empty cases). Full branch coverage.
- `claudePatterns.ts` — `isIdlePrompt` match / no-match / ANSI-stripped, alongside the existing `isWaitingForInput` tests.
- `store/workspaces.ts` — `applySessionEvent` drives the right status per event; aggregation surfaces correctly.
- `usePtySession.ts` — quiescence timer fires `done` after `QUIESCENCE_MS` with fake timers; blocked pattern cancels the timer; Enter emits `submitted`. Extends the existing hook suite.

## Scope boundary

Delivers #1 only.
- **#2 (notifications)** will subscribe to `applySessionEvent` transitions (e.g. `→ blocked`, `→ done`) for non-focused workspaces — not in scope here.
- **#3 (control API)** `wait` primitive will read these states — not in scope here.

## Out of scope / non-goals

- Multi-provider detection rules (#5 / phase 5.0.0) — the matchers stay Claude-specific.
- Persisting status across app restarts (#6).
- Any change to the Rust/PTY layer — detection is entirely frontend, off the existing `pty-data` stream.
