# Per-workspace notification mute — design

> Issue: [#153](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/153) · Date: 2026-07-17 · Status: approved, pre-implementation

## Goal

A user swamped by one noisy workspace can currently only globally disable notifications in Settings. Add a per-workspace mute: once muted, that workspace produces **no** Notification Center log entries, no unread-badge contribution, and no toast/system-notification/sound — full silence, not just suppressing the disruptive channels. Distinct from #138 (per-session mute idea) — this is workspace-level, toggled from the workspace list itself.

## 1. Data model — `store/workspaces.ts`

Add `muted?: boolean` to `Workspace`, mirroring the existing `pinned` field exactly: local-only (not synced to the backend, not sent in `toBackendPatch`), read from/written to the same local persistence path as `pinned` (the `local?.pinned` merge in the workspace-hydration function gets a `muted: local?.muted` sibling).

Add a `toggleMute(id: string): Promise<void>` action mirroring `togglePin`:

```ts
toggleMute: async (id) => {
  const next = get().workspaces.map((w) =>
    w.id === id ? { ...w, muted: !w.muted } : w,
  );
  set({ workspaces: next });
  await persistCache(next);
},
```

## 2. Enforcement — `lib/useNotificationWatcher.ts`

In the `useWorkspaces.subscribe` transition loop, before building the message/pushing/deciding, look up the transition's workspace and skip entirely if muted:

```ts
for (const t of transitions) {
  const ws = state.workspaces.find((w) => w.id === t.workspaceId);
  if (ws?.muted) continue;
  // ...existing push + shouldNotify + dispatch, unchanged
}
```

This is the single enforcement point. No changes needed to `store/notifications.ts` (push/log itself), `lib/notifications.ts` (`shouldNotify`), or `components/organisms/NotificationCenter.tsx` — since a muted workspace never gets a `push()` call, its group never appears in the panel and never contributes to the unread count. No dead branches to add on the read side.

## 3. UI — `components/molecules/WorkspaceContextMenu.tsx`

Add a "Mute notifications" / "Unmute notifications" `ContextMenuItem` (lucide `BellOff` / `Bell` icons), calling `toggleMute(workspace.id)`, placed next to the existing Pin/Unpin item (same kind of local toggle):

```tsx
<ContextMenuItem onClick={() => void toggleMute(workspace.id)}>
  {workspace.muted ? <Bell className="size-3" /> : <BellOff className="size-3" />}
  {workspace.muted ? "Unmute notifications" : "Mute notifications"}
</ContextMenuItem>
```

This menu is already wired into both the collapsed sidebar rail and the expanded `WorkspaceRow` (both via `ContextMenu`/`ContextMenuTrigger` + `WorkspaceContextMenu`), so both surfaces get the action for free.

## 4. Discoverability — `components/molecules/WorkspaceRow.tsx`

Add a small `BellOff` icon in the row's trailing-icon cluster when `workspace.muted`, in the same slot pattern as the existing `hasFlagged` → `Bookmark` icon (title="Notifications muted"), so a muted workspace is identifiable without opening the context menu — otherwise "unmute" is hard to rediscover once a workspace goes quiet.

## 5. Testing

- `store/workspaces.test.ts` — `toggleMute` flips `muted` and persists (mirror the existing `togglePin` test).
- `lib/useNotificationWatcher.test.tsx` — a transition on a muted workspace produces no `push`, no toast, no system notification, no sound; an unmuted workspace's transitions are unaffected (regression guard).
- `components/molecules/WorkspaceContextMenu.test.tsx` — menu item renders with the correct label/icon per `muted` state and calls `toggleMute` on click.
- `components/molecules/WorkspaceRow.tsx` — no dedicated test needed beyond existing render coverage patterns if any exist for `hasFlagged`; add one assertion for the muted icon appearing if a render test file already exists for this component, otherwise skip (pure JSX icon, no branching logic beyond the existing pattern).

## Scope boundary / non-goals

- No Settings-screen list of muted workspaces, no "muted" indicator inside the Notification Center panel itself (per approved design — mute/unmute lives entirely on the workspace list).
- No change to the global `NotificationSettings` toggles or `shouldNotify` decision table — this is an independent, earlier gate.
- Not synced to the backend, same as `pinned`.
