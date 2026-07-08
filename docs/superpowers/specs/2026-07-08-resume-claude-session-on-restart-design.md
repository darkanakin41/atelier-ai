# Resume Claude Code conversation on app restart

## Problem

Workspace pane layout already survives app restart: `sessionRestore.ts` persists a
`RestorableLayout` blueprint (pane tree, split sizes, session kind/name/flags) and
`rehydrate()` reconstructs the pane tree on `open()`. But every rehydrated `agent`
pane launches a brand-new `claude` process with no relation to the prior
conversation — the pane comes back, the conversation doesn't.

Live workspace switching (`App.tsx`) already keeps PTYs alive via a CSS
visibility trick — sessions only actually die on app restart, explicit session
close, or "reset session". So the only gap is app restart.

## Mechanism

Claude Code CLI supports:
- `claude --session-id <uuid>` — assign a specific id to a **new** conversation.
- `claude --resume <uuid>` — resume an existing conversation by id (requires the
  same working directory the session was created in; errors with
  "No conversation found..." if the id doesn't exist — no silent fallback).

Atelier's `Session.sessionId` is already a `crypto.randomUUID()`, but it churns
on every rehydrate (`blueprintToNode` mints a new one). We add a separate,
stable `claudeSessionId` that survives the blueprint round-trip.

## Changes

1. **`workspaceTypes.ts`** — `Session` gains:
   - `claudeSessionId?: string` — the Claude Code session UUID (agent-kind only).
   - `claudeSessionStarted?: boolean` — whether `claude` has actually been
     launched with that id at least once (decides `--session-id` vs `--resume`).

2. **`workspaces.ts` `makeSession()`** — generates `claudeSessionId` via
   `crypto.randomUUID()` when `kind === "agent"`.

3. **`agents.ts` `buildCommand()`** — new optional param
   `claudeSession?: { id: string; resume: boolean }`. Appends `--session-id <id>`
   or `--resume <id>` to the claude invocation, on both the local pwsh path and
   the remote ssh path.

4. **`App.tsx`** — passes `claudeSession` to `buildCommand` for agent-kind panes
   when `session.claudeSessionId` is set: `{ id: session.claudeSessionId, resume: !!session.claudeSessionStarted }`.

5. **First-output tracking** — a new store action `markClaudeSessionStarted(workspaceId, sessionId)`
   sets `claudeSessionStarted = true` and persists immediately (same pattern as
   `flagSession`). Wired via the existing `onFirstOutput` callback
   (`usePtySession` → `Terminal.tsx` → `SessionPane`), but only fires the store
   action when `claudeSessionStarted` isn't already true.

6. **`sessionRestore.ts`** — `RestorableNode` (leaf variant) gains
   `claudeSessionId?` and `claudeSessionStarted?`. `nodeToBlueprint` /
   `blueprintToNode` carry both through **verbatim** — `blueprintToNode` must
   NOT mint a new `claudeSessionId` the way it does for `sessionId`.

7. **`resetSession`** — generates a fresh `claudeSessionId` and clears
   `claudeSessionStarted`, alongside the existing epoch bump. "Reset" means a
   genuinely new conversation, not a resume.

8. **Closed panes** — `closeSession` already removes the leaf from the tree, so
   a closed pane's `claudeSessionId` never reappears in the persisted blueprint.
   No special-casing needed.

## Explicitly out of scope

- Terminal and watch panes — no Claude conversation concept applies.
- Auto-recovery when `--resume` fails (missing/corrupted transcript). Claude
  Code errors in the terminal; the user's existing "reset session" action is
  the manual escape hatch. Adding output-scraping retry logic would be a much
  bigger change for a rare edge case.
- Cross-machine resume (remote workspace transcripts live on the remote host's
  `~/.claude/projects/...`; this only works if the same host is used, which
  is already implied by `remoteHost` being stable per workspace).

## Testing

- `agents.ts`: `buildCommand` with `claudeSession` unset (unchanged behavior),
  `{resume: false}` → `--session-id <id>`, `{resume: true}` → `--resume <id>`,
  on both local and remote paths.
- `workspaces.ts`: `makeSession` assigns `claudeSessionId` only for
  `kind === "agent"`; `resetSession` rotates it and clears `claudeSessionStarted`;
  new `markClaudeSessionStarted` action.
- `sessionRestore.ts`: round-trip `toBlueprint` → `rehydrate` preserves
  `claudeSessionId`/`claudeSessionStarted` unchanged.
