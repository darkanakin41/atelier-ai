# File viewer opens as a real session pane

## Problem

Clicking a file in the workspace panel's Files tab currently squeezes the
`FileExplorer` tree down to a 36px rail and renders `CodeViewer` inline beside
it, inside `WorkspacePanel`'s Files tab body. It is not part of the pane
tree — it can't be split, moved, made fullscreen, or dragged, and it
disappears the moment you switch tabs away and back only survives because
`WorkspacePanel` keeps local `selectedFile` state.

The desired outcome, matching how tool runs already work (see
`2026-07-12-tool-run-session-pane-design.md`): opening a file creates a real
pane in the workspace's pane tree, with the same `SessionPane` chrome
(header, split, fullscreen, close, flag) as an agent/terminal/script pane.

## Data model

Add `"file"` to the session-kind union:

- `Session["kind"]` (`workspaceTypes.ts`): `"agent" | "terminal" | "watch" | "script" | "file"`
- `SessionKind` (`sessionStatus.ts`): same addition

`Session` gains one optional field, set only for `kind === "file"`:

- `filePath?: string` — absolute path to the file being viewed.

`session.name` holds the display filename (e.g. `"App.tsx"`), same pattern as
`script` sessions using `name` for the tool's display name.

### Status semantics

A `file` pane has no process — nothing ever calls `applySessionEvent` for it.
`makeSession("file")` sets `status: "idle"` directly at creation (unlike the
default `"working"` used for agent/terminal/script), since there is no
launch to wait on. No changes needed to `reduceStatus` — file sessions simply
never receive events, so the initial `idle` status never transitions.

## Pane placement

Reuses the existing `appendRootSplit` helper (`paneTree.ts`), added for tool
runs. Opening a file always calls it with `direction: "horizontal"` and
`newSize: 0.35` — a right-hand column, independent of whichever pane is
currently focused.

## Dedupe: one file pane, swap content

New store action on `useWorkspaces`:

```ts
openFile: (workspaceId: string, file: { name: string; path: string }) => void
```

Behavior:

1. Collect the workspace's current leaves.
2. If one has `kind === "file"` → update its `name`/`filePath` in place via
   `replaceSession` and focus it (no new pane, no matter how many files have
   been opened before — this is a single reused "preview" pane, not one pane
   per file).
3. Otherwise: build a session via `makeSession("file")`, attach
   `filePath` from `file.path` and `name` from `file.name`, splice it into the
   layout with `appendRootSplit`, and focus it.

## Wiring changes

- **`WorkspacePanel.tsx`**: remove `selectedFile` state and the split-width
  Files-tab layout (the `w-36 shrink-0 border-r` / inline `CodeViewer` block).
  `FileExplorer` renders at full tab width again. `onFileSelect` now calls
  `useWorkspaces.getState().openFile(workspaceId, file)` (plus the existing
  `addRecentFile`) instead of `setSelectedFile`. `selectedPath` passed to
  `FileExplorer` is derived from the live pane tree (the current `kind ===
  "file"` leaf's `filePath`, via a `useWorkspaces` selector) so the tree still
  highlights whichever file is currently open in the pane.
- **`App.tsx`**: command-resolution chain (`cmd = session.kind === "terminal"
  ? ... : session.kind === "watch" ? ... : session.kind === "script" ? ... :
  buildCommand(...)`) gets a `session.kind === "file"` branch returning `{
  command: "", args: [], cwd: undefined }`, same shape as the `watch` branch,
  ahead of the `agent` fallback. No PTY is ever spawned for a file pane since
  `SessionPane` skips mounting `Terminal` for this kind (see below).
- **`SessionPane.tsx`**:
  - Renders `CodeViewer` instead of `Terminal` when `session.kind === "file"`
    (`filename={session.name}`, `path={session.filePath}`, `remoteHost`,
    `hideHeader`).
  - Default-label switch gets a `"file"` case (falls back to the filename
    already in `session.name` in practice, same as `script`'s `"TOOL"`
    fallback rarely rendering).
  - Reset and Export-transcript header buttons are hidden for `kind ===
    "file"` — both operate on a PTY/terminal buffer that doesn't exist for
    this kind.
- **`CodeViewer.tsx`**: gains an optional `hideHeader?: boolean` prop
  (default `false`). When `true`, skips its own filename/close bar — the
  `SessionPane` header already shows the label and close button. The existing
  `WorkspacePanel`-inline usage is deleted, so today `hideHeader` will only
  ever be passed `true`, but the prop keeps `CodeViewer` correct for a
  standalone chrome-ful usage if one is ever added back; `onClose` becomes
  optional accordingly (only read when the header renders).

## Persistence

File panes are ephemeral previews, not resumable state. In `persistSessions`
(`workspaces.ts`), prune `"file"` leaves the same way `"watch"` and `"script"`
already are, before building the restore blueprint:

```ts
const root = pruneKind(pruneKind(pruneKind(layout.root, "watch"), "script"), "file");
```

No changes needed to `RestorableNode`/`toBlueprint`/`rehydrate` — pruned
leaves never reach them.

## Testing

- `workspaces.test.ts`: `openFile` — creates a pane on first call; reuses and
  updates the existing file pane (no duplicate leaf) on a second call with a
  different file; focuses the existing pane.
- `sessionStatus.test.ts`: no new cases needed (file sessions never enter
  `reduceStatus`), but confirm `SessionKind` accepts `"file"` at the type
  level via existing exhaustiveness patterns if any.
- `SessionPane.test.tsx` (if present) / new test: `kind === "file"` renders
  `CodeViewer` not `Terminal`, and hides Reset/Export buttons.
- `WorkspacePanel.test.tsx`: update Files-tab expectations — clicking a file
  calls `openFile` on the workspaces store instead of setting local
  `selectedFile` state; remove assertions tied to the inline split-width
  layout.
- `CodeViewer.test.tsx`: `hideHeader` suppresses the header row; default
  (`false`)/omitted still renders it.

## Out of scope

- No change to how files/directories are listed or navigated in
  `FileExplorer` — only what happens on file click.
- No new UI affordance beyond existing pane chrome (no dedicated file-pane
  icon, no tabs-within-a-pane for multiple simultaneously open files — that's
  the "always open a new pane per file" alternative this design explicitly
  did not pick).
- Remote file viewing (`remoteHost`) already works through `CodeViewer`'s
  existing `localOrRemote` read path — no changes needed there.
