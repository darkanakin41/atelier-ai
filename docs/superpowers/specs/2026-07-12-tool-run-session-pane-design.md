# Tool runs open as real session panes

## Problem

Running a tool from the workspace panel (an npm script, a make target) currently
opens a `ScriptDrawer`: a single `h-56` strip rendered below the entire
workspace, holding one raw PTY. It is not part of the pane tree — it can't be
split, doesn't get the `SessionPane` header/status/close-confirm chrome, and
only one script can be visible per workspace at a time (keyed by
`workspaceId` in `App.tsx`'s `drawerScripts` state).

The desired outcome: a tool run creates a proper session pane, indistinguishable
in chrome from an agent or terminal pane, living in the same pane tree as
everything else.

## Data model

Add `"script"` to the session-kind union:

- `Session["kind"]` (`workspaceTypes.ts`): `"agent" | "terminal" | "watch" | "script"`
- `SessionKind` (`sessionStatus.ts`): same addition

`Session` gains three optional fields, set only for `kind === "script"`:

- `scriptCommand?: string`
- `scriptArgs?: string[]`
- `scriptCwd?: string`

Unlike `agent`/`terminal` sessions (whose command is derived from workspace
state — `ws.agentId`/`ws.folder` — at render time), a script session carries
its own invocation directly, because it doesn't correspond to "the workspace's
shell" or "the workspace's agent" — it's an arbitrary one-off command (the npm
script's run command, or an SSH-wrapped remote invocation).

`session.name` holds the tool's display name (e.g. `"dev"`, `"build"`), set at
creation time from the run spec.

### Status semantics

No new branch is needed in `reduceStatus`. A `"script"` kind falls through to
the same default `switch` branch `"agent"` already uses:

- `"started"` → `working`
- `"exited"` → `exited`
- other events (`blocked`/`submitted`/`done`/`focused`) are never fired for
  script sessions in practice, but the existing default-branch handling for
  them is harmless.

This means a running tool pane shows status `working`, and closing it while
`working` goes through the existing `useConfirmedPaneClose` guard in
`SessionPane` — already wired generically, no new code needed there.

## Pane placement

New pure helper in `paneTree.ts`:

```ts
function appendRootSplit(
  root: PaneNode | null,
  direction: SplitDirection,
  newSession: Session,
  newSize: number,
): PaneNode
```

Wraps the *entire current root* (whatever pane or split tree already exists)
and a new leaf for `newSession` into one `SplitNode` with the given
`direction`, sized `[1 - newSize, newSize]`. If `root` is `null` (workspace has
no panes yet), returns just the new leaf.

Tool runs always call this with `direction: "vertical"` and `newSize: 0.3` —
matching the old drawer's visual weight (a smaller strip below existing
panes), but now a first-class pane. Placement always targets the workspace
root, never the currently focused pane — consistent regardless of what's
focused when the tool is run.

## Dedupe: focus, don't duplicate

New store action on `useWorkspaces`:

```ts
runScript: (workspaceId: string, spec: { name: string; command: string; args: string[]; cwd: string | undefined }) => void
```

Behavior:

1. Collect the workspace's current leaves.
2. If one has `kind === "script"`, `status !== "exited"`, and `name === spec.name`
   → `focusSession(workspaceId, thatSession.sessionId)` and return (no new pane).
3. Otherwise: build a session via `makeSession("script")`, attach
   `scriptCommand`/`scriptArgs`/`scriptCwd` from `spec`, splice it into the
   layout with `appendRootSplit`, and focus it.

This avoids double-running the same tool (e.g. clicking "dev" twice) and the
resulting port-conflict errors — matching the failure visible in the
screenshot that prompted this change.

## Wiring changes

- **`App.tsx`**: remove `drawerScripts` state, `closeDrawer`, the `ScriptDrawer`
  import, and its render block (currently ~line 754-771). `WorkspacePanel`'s
  `onRunScript` prop calls `useWorkspaces.getState().runScript(activeId, spec)`
  directly instead of setting local state.
- **`ScriptDrawer.tsx`**: deleted, along with the `DrawerScript` type.
- **Command resolution** in the pane-tree render (`App.tsx`, the `cmd =
  session.kind === "terminal" ? ... : session.kind === "watch" ? ... :
  buildCommand(...)` chain): add a `session.kind === "script"` branch that
  returns `{ command: session.scriptCommand!, args: session.scriptArgs ?? [],
  cwd: session.scriptCwd }` directly from the session, ahead of the `agent`
  fallback.
- **`SessionPane.tsx`** label fallback (the line producing `SHELL`/`WATCH`/
  `#NN`): add `session.kind === "script" ? "TOOL"` alongside the existing
  cases. Cosmetic only — `session.name` is always set for script sessions, so
  this fallback rarely renders.

## Persistence

Script sessions are ephemeral tool invocations, not resumable the way agent
sessions (via `claudeSessionId`) or terminal sessions (via the workspace's
shell) are. A restart should not relaunch `pnpm dev`. In `persistSessions`
(`workspaces.ts`), prune `"script"` leaves the same way `"watch"` leaves
already are, before building the restore blueprint:

```ts
const root = pruneKind(pruneKind(layout.root, "watch"), "script");
```

No changes needed to `RestorableNode`/`toBlueprint`/`rehydrate` — pruned
leaves never reach them.

## Testing

- `paneTree.test.ts`: `appendRootSplit` — null root, existing single leaf,
  existing split tree; verify sizing and direction.
- `workspaces.test.ts`: `runScript` — creates a pane on first call; focuses
  the existing pane (no duplicate) on a second call with the same `name`;
  creates a new pane if the prior same-named pane has `status === "exited"`.
- `sessionStatus.test.ts`: `"script"` kind behaves identically to `"agent"`
  in `reduceStatus` for `started`/`exited`.
- Remove `ScriptDrawer.tsx`'s own tests (component deleted); update
  `App.test.tsx` and `WorkspacePanel.test.tsx` expectations to assert
  `runScript` is invoked (directly or via the store) instead of drawer state.

## Out of scope

- No change to how npm/make scripts are discovered or listed in
  `WorkspacePanel` — only how a run request is dispatched.
- No new UI affordance beyond the existing pane chrome (no special "tool"
  icon set, no dedicated drawer-replacement UI).
