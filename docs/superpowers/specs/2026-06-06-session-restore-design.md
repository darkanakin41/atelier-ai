# Session restore on launch (layout only) — design

> Issue: [#6](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/6) · Date: 2026-06-06 · Status: approved, pre-implementation

## Goal

After an app restart, reopening a workspace brings its previous pane layout back and relaunches its agents — so you pick up where you left off instead of re-assembling your setup by hand. Layout only: agents start fresh (no prior conversation). Purely local; no backend dependency.

## Current behaviour

The full layout (sessions + direction + active) is **already persisted** to the local tauri-store under `workspace-layouts` via `persistLayouts`. But `load()` deliberately discards the sessions on restore (`sessions: []`), keeping only `direction`. So today: workspaces and split direction survive a restart, open panes do not.

Architectural constraint: in `App.tsx`, **every workspace's panes are rendered at all times** (active visible, others `visibility:hidden` but mounted), and a `SessionPane` starts its PTY/agent the moment it mounts. So restoring sessions into `layouts` at boot would relaunch every agent in every workspace at once. The design avoids this with lazy, on-open rehydration.

## Decisions (from brainstorming)

- **Lazy restore on open.** Nothing launches at boot. Opening a workspace recreates its panes and launches its agents — only for that workspace.
- **Start at the launcher.** Boot shows the launcher with nothing running; the user clicks a workspace to restore it.
- **Replay deferred.** No transcript/scrollback replay (follow-up issue). Keeps #6 fully local.
- **Silent restore.** No sidebar "saved sessions" hint; opening simply restores.

## Data model

A per-workspace **blueprint** — the durable, status-free snapshot of a pane arrangement:

```ts
type RestorableLayout = {
  sessions: { kind: "agent" | "terminal"; name?: string }[]; // in display order
  direction: SplitDirection;
  activeIndex: number; // index of the active pane in `sessions` (-1 if none)
};
```

Persisted locally under a new key `saved-sessions` (`Record<workspaceId, RestorableLayout>`). It replaces the session-bearing role of the current `workspace-layouts` persistence (direction lived there; it now lives in the blueprint).

## Architecture — all in `store/workspaces.ts`

### Pure helpers (unit-tested)
- **`toBlueprint(layout: WorkspaceLayout): RestorableLayout`** — maps live sessions to `{ kind, name }`, carries `direction`, computes `activeIndex` from `activeSessionId` (find index; `-1` if not found).
- **`rehydrate(bp: RestorableLayout): { sessions: Session[]; activeSessionId: string }`** — for each blueprint entry, build a fresh `Session` (`sessionId: crypto.randomUUID()`, `kind`, `name`, `status: "working"`, `epoch: 0`); `activeSessionId` = the new id at `bp.activeIndex` (or `""` when `activeIndex < 0` / out of range).

New session ids are minted on every restore (clean, collision-free; no backend session reuse since replay is deferred).

### State
- New field `restorable: Record<string, RestorableLayout>` (in-memory; the blueprints not yet consumed this session).

### `load()`
- Read the persisted `saved-sessions` map → set `restorable` to it (filtered to workspaces present in `cached`).
- **Migration:** if `saved-sessions` is absent (existing users upgrading), derive the blueprints from the legacy `workspace-layouts` key via `toBlueprint` on each stored layout, so the last arrangement still restores on the first post-upgrade launch.
- Set `layouts[wsId] = { sessions: [], direction: bp.direction, activeSessionId: "" }` for each — workspaces exist with the right direction, but no panes mount. (No auto-open; launcher shows.)

### `open(wsId)`
- After the existing activate logic: if `layouts[wsId].sessions` is empty and `restorable[wsId]` exists, rehydrate — set `layouts[wsId].sessions` and `activeSessionId` from `rehydrate(restorable[wsId])`, keep `direction`, then **delete `restorable[wsId]`** (consume). This mounts the panes → agents launch via the existing path. Update `sessionCount` on the workspace to match.

### Persistence
Replace `persistLayouts` writes with `persistSessions()`, which writes the `saved-sessions` map computed as, for every known workspace id:

```
saved[wsId] = restorable[wsId] ?? toBlueprint(layouts[wsId])
```

So an **un-opened** workspace keeps its stored blueprint verbatim (never clobbered by its empty live layout), while an **opened** one derives its blueprint from current live panes (including becoming empty if the user closed them all). `persistSessions()` is called everywhere `persistLayouts` is today (add/close/rename/reorder/setDirection/mark… session mutations).

## Edge cases

- **Folder gone / remote unreachable on restore** — the pane mounts and its agent launch fails exactly like a normal launch (`[failed to start pty…]`). No special handling (only validate at real boundaries).
- **Empty blueprint** — `open` finds nothing to rehydrate → the existing "No active sessions" empty state.
- **Restored agents are fresh** — `status: "working"`; #2's notification watcher behaves normally.
- **Workspace deleted** — its blueprint is dropped with the workspace (the `remove` path already prunes layouts; extend to prune `restorable` + the persisted map).

## Testing

- `toBlueprint` — order preserved, `activeIndex` resolved (including not-found → -1), direction carried, agent+terminal kinds.
- `rehydrate` — fresh unique ids, `status: "working"`, name/kind/order preserved, `activeSessionId` from `activeIndex` (and `""` when -1/out of range).
- Store: `open` rehydrates + consumes (restorable entry gone, panes present); persistence keeps an **un-opened** workspace's blueprint intact while it persists; opening then closing all panes persists an empty blueprint; a second `open` in the same session does not duplicate (blueprint already consumed).

## Out of scope

- Transcript/scrollback replay (follow-up).
- Live-process survival across restart (needs a detached server → 3.0.0).
- Any backend dependency or auto-open-on-boot.
