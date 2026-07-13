# Web preview opens as a real session pane

## Problem

Preview today lives as a 4th tab (`"preview"`) in `WorkspacePanel`, rendering
`PreviewTabBody`: a URL bar, a dev-server-detected banner, and a native
WebView2 child window bounds-synced to a div via `usePreviewIpc`. It is not
part of the pane tree — it can't be split, moved, or made fullscreen, only
one workspace's preview can be visible at a time (`WorkspacePanel` is only
ever mounted for the active workspace), and switching away from the tab
closes the native webview even though the "preview" tab button itself stays
visible regardless of tab.

The desired outcome, matching how tool runs and file views already do (or
will do — see `2026-07-12-tool-run-session-pane-design.md` and
`2026-07-13-file-viewer-session-pane-design.md`): a preview creates a real
pane in the workspace's pane tree, with the same `SessionPane` chrome
(header, split, fullscreen, close, flag) as an agent/terminal/script pane,
opened via a button in the workspace header rather than a tab click.

## Data model

Add `"preview"` to the session-kind union:

- `Session["kind"]` (`workspaceTypes.ts`): `"agent" | "terminal" | "watch" | "script" | "preview"`
- `SessionKind` (`sessionStatus.ts`): same addition

`Session` gains one optional field, set only for `kind === "preview"`:

- `previewUrl?: string` — the URL currently loaded in this pane's webview.
  Absent means the pane is open but no URL has been navigated to yet (blank
  URL bar, no webview).

### Status semantics

A `preview` pane has no process — nothing ever calls `applySessionEvent` for
it (no `Terminal` is ever mounted for this kind, so there's no `onExit`/
`onEvent` wiring to trigger one). `makeSession("preview")` sets
`status: "idle"` directly at creation (the same override already needed for
`"file"`), instead of the default `"working"` used for agent/terminal/script.
No changes needed to `reduceStatus` — preview sessions simply never receive
events, so the initial `idle` status never transitions.

## Pane placement

Reuses `appendRootSplit` (`paneTree.ts`). Opening a preview always calls it
with `direction: "horizontal"` and `newSize: 0.35` — a right-hand column,
same placement as the file-viewer pane. Placement always targets the
workspace root, never the currently focused pane.

## Trigger: workspace-header button

`App.tsx`'s workspace header (the `<header>` block around line 428, holding
"New terminal session" / "New session" / `LaunchPopover` / `WatchPopover`)
gets one more always-visible icon button, next to `WatchPopover`:

```tsx
<Button
  variant="ghost"
  size="icon-sm"
  title="Open preview pane"
  onClick={() => activeId && openPreviewPane(activeId)}
>
  <Globe className="size-4" />
</Button>
```

Shown whenever `isWorkbenchSpace` is true (same condition already gating the
rest of that button group) — not gated on `canLaunchHere`, since opening a
preview pane doesn't require launching anything.

## Dedupe: one preview pane, swap content

New store action on `useWorkspaces`, replacing `openPreview`:

```ts
openPreviewPane: (workspaceId: string, url?: string) => void
```

Behavior (mirrors `runScript`'s existing/create split):

1. Collect the workspace's current leaves.
2. If one has `kind === "preview"` → if `url` is given, update its
   `previewUrl` in place via `replaceSession`; focus it either way (no new
   pane, no matter how many times this is called — one reused preview pane
   per workspace, not one per URL).
3. Otherwise: build a session via `makeSession("preview")`, set
   `previewUrl: url` (possibly `undefined` — a blank pane with an empty URL
   bar, when the header button is clicked with nothing detected or typed
   yet), splice it into the layout with `appendRootSplit`, and focus it.

The pane's own URL bar (see below) calls this same action on Enter/reload —
navigating within an already-open, already-focused pane just updates that
pane's `previewUrl` through the same existing-pane branch.

Closing the pane uses the existing generic `closeSession(workspaceId,
sessionId)` path (same as every other kind) — no dedicated `closePreview`
action is needed anymore.

## Detection (unchanged mechanism, new destination)

`previewDetections: Record<string, string>` and `setDetectedPreviewUrl` stay
as today (ephemeral, ephemeral toast on new detection). Two changes:

- The no-op guard that currently checks `workspace.preview?.url === url`
  instead checks the workspace's live preview pane (if any):
  `collectLeaves(layout.root).find(l => l.session.kind === "preview")?.session.previewUrl === url`.
- The toast's "Open preview" action calls `openPreviewPane(workspaceId, url)`
  instead of `openPreview`.

## Pane body: `PreviewPaneBody`

`PreviewTabBody` is renamed/repurposed into `PreviewPaneBody`, rendered by
`SessionPane` instead of `Terminal` when `session.kind === "preview"`
(mirroring `CodeViewer` for `"file"`):

- Drops its own close (`✕`) button and `onClose` prop — the `SessionPane`
  header already has one.
- `url` prop becomes `session.previewUrl`; `onOpenUrl` calls
  `openPreviewPane(workspaceId, url)` instead of the old per-workspace
  `openPreview`.
- `detectedUrl` prop still comes from `previewDetections[workspaceId]`,
  threaded into `SessionPane` the same way `workspaceId` already is.
- Keeps: URL input, reload button, "open in default browser" button, the
  green detection banner, the webview anchor div, `usePreviewIpc`.

`SessionPane.tsx` changes:

- Renders `PreviewPaneBody` instead of `Terminal` when `session.kind ===
  "preview"` (`workspaceId`, `session`, `detectedUrl`, `visible`).
- Default-label switch gets a `"preview"` case (`"PREVIEW"`), alongside
  `"WATCH"`/`"TOOL"` — cosmetic, rarely renders since a URL bar is always
  present in the pane body regardless of `session.name`.
- Reset and Export-transcript header buttons are hidden for `kind ===
  "preview"` — both operate on a PTY/terminal buffer that doesn't exist for
  this kind.
- `App.tsx`'s `cmd` resolution chain gets a `session.kind === "preview"`
  branch returning `{ command: "", args: [], cwd: undefined }`, same shape
  as `"watch"`, ahead of the `agent` fallback — no PTY is ever spawned.

## Visibility: hiding the native webview across workspaces and fullscreen

Today `PreviewTabBody`/`usePreviewIpc` only ever exist for the *active*
workspace, because `WorkspacePanel` is mounted once, scoped to `activeId`
(`App.tsx` line ~778). Moving preview into `SessionPane` changes that:
**all** workspaces' pane trees stay mounted simultaneously (App.tsx keeps
inactive workspaces' PTYs alive by hiding them with `invisible
pointer-events-none`, not `display:none`) — and `invisible` still gives the
anchor div a real, non-zero `getBoundingClientRect()`. A native WebView2
child window is an OS-level surface, not a styled DOM node, so it does not
respect `visibility: hidden`. Left unhandled, an inactive workspace's
preview pane would keep its webview positioned on top of whatever the
*active* workspace is currently showing.

`SessionPane` already threads a `visible` prop for exactly this
active-workspace-and-not-eclipsed-by-another-fullscreen-pane condition
(`visible={isActiveWs && (!fsId || session.sessionId === fsId)}`, passed to
`Terminal` today). `PreviewPaneBody`/`usePreviewIpc` take the same prop:

- `usePreviewIpc` gains a `visible: boolean` parameter and depends on it in
  its effect alongside `url`.
- When `visible` flips to `false`: call a new Rust command
  `preview_set_visible(id, false, gen)` instead of tearing the webview down —
  preserves scroll position/JS state across a workspace switch or another
  pane going fullscreen, unlike destroying and recreating via
  `preview_close`/`preview_open`.
- When `visible` flips to `true` (and a URL is set): call
  `preview_set_visible(id, true, gen)`, then re-send bounds (a hidden
  webview's bounds may be stale if the pane resized while hidden).
- Actual close (pane closed by the user) still uses `preview_close`.

**New Rust command** (`preview.rs`):

```rust
#[tauri::command]
pub async fn preview_set_visible(
    state: State<'_, PreviewState>,
    id: String,
    visible: bool,
    gen: u64,
) -> Result<(), String> {
    if let Some(entry) = lock(&state).get(&id) {
        if entry.gen == gen {
            if visible { entry.webview.show() } else { entry.webview.hide() }
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
```

Registered in `lib.rs`'s `generate_handler!` and granted in
`capabilities/default.json` alongside the existing three preview commands.

## Wiring changes

- **`App.tsx`**: add the header button (above); add the `"preview"` branch
  to the `cmd` resolution chain; thread `visible` into `SessionPane` (already
  computed per-leaf today, just needs to reach `PreviewPaneBody` through
  `SessionPane`'s existing `visible` prop — no new prop on `SessionPane`
  itself).
- **`WorkspacePanel.tsx`**: remove the `"preview"` tab entirely —
  `Tab` shrinks back to `"tools" | "files" | "skills"`. Remove the tab
  button, its green-dot badge, the `activeTab === "preview"` render block,
  and the `previewUrl`/`previewDetectedUrl`/`openPreview`/`closePreview`
  selectors/effect (the `useEffect` that force-switches to the preview tab
  on `previewUrl` change is deleted along with the tab).
- **`store/workspaces.ts`**: remove `Workspace.preview` field entirely (see
  Persistence below); remove `openPreview`/`closePreview` actions; add
  `openPreviewPane`; update `setDetectedPreviewUrl`'s no-op guard as
  described above.
- **`PreviewTabBody.tsx`** → **`PreviewPaneBody.tsx`** (moved to
  `components/organisms/`, already its home): drop `onClose`, adjust props
  as described above.
- **`usePreviewIpc.ts`**: add `visible` parameter and the show/hide branch;
  keep the existing open/resize/close logic for the create/destroy paths.
- **`preview.rs`**: add `preview_set_visible`.

## Persistence

Preview panes are ephemeral, like `"watch"`/`"script"` panes — not resumable
state. `Workspace.preview` (the persisted `{ url }` field) is removed
entirely; there is nothing preview-related left in `workspaces.json` beyond
what pane pruning already discards. In `persistSessions` (`workspaces.ts`),
prune `"preview"` leaves the same way `"watch"`/`"script"` already are:

```ts
const root = pruneKind(pruneKind(pruneKind(layout.root, "watch"), "script"), "preview");
```

Reopening a preview after a restart means re-detecting the dev server or
clicking the header button and retyping the URL — no change to
`RestorableNode`/`toBlueprint`/`rehydrate`.

## Testing

- `paneTree.test.ts`: no new cases — `appendRootSplit` is already covered
  generically.
- `workspaces.test.ts`: `openPreviewPane` — creates a pane on first call
  (with and without a `url` argument); reuses and updates the existing
  preview pane's `previewUrl` (no duplicate leaf) on a second call; focuses
  the existing pane on a call with no `url` argument. `setDetectedPreviewUrl`
  — no-op when the workspace's live preview pane already shows that URL.
- `sessionStatus.test.ts`: no new cases needed (preview sessions never enter
  `reduceStatus`), but confirm `SessionKind` accepts `"preview"` at the type
  level via existing exhaustiveness patterns if any.
- `SessionPane.test.tsx`: `kind === "preview"` renders `PreviewPaneBody` not
  `Terminal`, and hides Reset/Export buttons.
- `PreviewPaneBody.test.tsx` (renamed from `PreviewTabBody.test.tsx`): update
  for dropped `onClose`; existing URL-bar/banner/reload tests carry over.
- `usePreviewIpc.test.ts`: new cases for the `visible` param — `visible:
  false` calls `preview_set_visible(id, false, gen)` rather than
  `preview_close`; `visible: true` re-sends bounds.
- `WorkspacePanel.test.tsx`: remove all preview-tab assertions (tab, badge,
  banner, effect).
- `App.test.tsx`: header button renders when `isWorkbenchSpace`, calls
  `openPreviewPane(activeId)`.

## Out of scope

- No change to `detectDevServer` or the detection call site in
  `usePtySession` — only what happens once a URL is detected or the button
  is clicked.
- No new UI affordance beyond existing pane chrome and the one header
  button (no dedicated preview-pane icon in the pane header itself beyond
  the existing generic label).
- Still one preview pane per workspace — no multi-preview grid, consistent
  with the original preview spec's scope.
- Remote workspaces: preview already only makes sense for a local dev server
  the current machine can reach; no change to that constraint.
