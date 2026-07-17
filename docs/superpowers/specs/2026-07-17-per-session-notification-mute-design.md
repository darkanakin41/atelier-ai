# Per-session notification mute — design

> Issue: [#138](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/138) · Date: 2026-07-17 · Status: approved, pre-implementation

## Goal

Let a user mute a single session pane's notifications while its sibling sessions in the same workspace still notify normally. Complements the already-shipped per-workspace mute (#153 / !175): that gate is keyed on `workspaceId` only and has no session-level granularity. Muting a session means full silence for that session's transitions — no Notification Center log entry, no unread-badge contribution, and no toast/system-notification/sound — matching the workspace-mute behavior exactly, just scoped one level down.

## 1. Data model — `lib/workspaceTypes.ts`

Add `muted?: boolean` to `Session`, mirroring the existing `flagged` field exactly:

```ts
export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "watch" | "script" | "preview" | "file";
  status: SessionStatus;
  flagged?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  muted?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  ...
};
```

Persisted to the restore blueprint in `lib/sessionRestore.ts`, mirroring the three existing `flagged` touch points:
- The blueprint type (`flagged?: boolean;` sibling)
- `toBlueprint` (`flagged: node.session.flagged,` sibling)
- `rehydrate` (`flagged: bp.flagged,` sibling)

## 2. Store action — `store/workspaces.ts`

Add `muteSession(workspaceId: string, sessionId: string, muted: boolean): Promise<void>` (well, `void` — matches `flagSession`'s sync signature) mirroring `flagSession` (`store/workspaces.ts:1079-1093`) exactly:

```ts
muteSession: (workspaceId, sessionId, muted) => {
  // muted is part of the restore blueprint — persist immediately.
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout || !layout.root) return s;
    const next = muted || undefined;
    const existing = findLeaf(layout.root, sessionId)?.session;
    if (!existing || existing.muted === next) return s;
    const root = replaceSession(layout.root, sessionId, (sess) => ({ ...sess, muted: next }));
    nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
    return { layouts: nextLayouts };
  });
  if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
},
```

Add `muteSession: (workspaceId: string, sessionId: string, muted: boolean) => void;` to the store's action-type block, next to `flagSession`.

## 3. Enforcement — `lib/useNotificationWatcher.ts`

The transition loop already looks up `ws` (the workspace) before deciding whether to `continue` past the workspace-mute gate. Add a session-level lookup and gate right after it, before the `push()` call:

```ts
for (const t of transitions) {
  const ws = state.workspaces.find((w) => w.id === t.workspaceId);
  if (ws?.muted) continue;

  const sessions = collectLeaves(state.layouts[t.workspaceId]?.root ?? null).map((l) => l.session);
  const session = sessions.find((s) => s.sessionId === t.sessionId);
  if (session?.muted) continue;

  const { title, body, workspaceName, label, status } = buildMessage(t, state, ws, sessions, session);
  // ...unchanged
}
```

`buildMessage` already re-derives `sessions`/`session` internally (via `collectLeaves` + `findIndex`) for the label lookup — pass the already-computed `sessions`/`session` through instead of re-deriving them a second time, avoiding a duplicate `collectLeaves` walk per transition.

This is the single enforcement point, same as the workspace gate: skipping the `push()` call guarantees zero Notification Center log entry and zero unread-badge contribution (confirmed by reading `store/notifications.ts` — a `NotificationEvent` only exists after `push`), and skipping past the `shouldNotify`/toast/system/sound block guarantees full silence there too. Workspace mute and session mute are independent, sequential gates — muting the workspace silences everything regardless of individual session mute state; muting one session silences only that session's transitions within an otherwise-active workspace.

No changes needed to `store/notifications.ts`, `lib/notifications.ts` (`shouldNotify`), or `components/organisms/NotificationCenter.tsx` — same reasoning as the workspace-mute design: a muted session never gets a `push()` call, so it never appears in the panel and never contributes to the unread count.

## 4. UI — `components/SessionPane.tsx`

Add a `Bell`/`BellOff` icon button to the pane header's icon-button row, right next to the existing Flag button (`components/SessionPane.tsx:328-341`), same interaction pattern:

```tsx
<button
  type="button"
  onClick={handleMute}
  className={cn(
    "rounded p-0.5 transition-colors hover:bg-muted/60",
    session.muted
      ? "text-sky-400 hover:text-sky-300"
      : "text-muted-foreground/50 hover:text-foreground",
  )}
  tabIndex={-1}
  title={session.muted ? "Unmute notifications" : "Mute notifications"}
>
  {session.muted ? <BellOff className="size-3" /> : <Bell className="size-3" />}
</button>
```

Add a new `onMute?: (muted: boolean) => void` prop to `SessionPane`'s `Props` type (next to `onFlag`), and a `handleMute` handler mirroring `handleFlag` (line 136: `onFlag?.(!session.flagged)`):

```ts
const handleMute = () => { onMute?.(!session.muted); };
```

## 5. Wiring — `App.tsx`

Next to the existing `flagSession` wiring (`App.tsx:76`, `:603`):

```ts
const muteSession = useWorkspaces((s) => s.muteSession);
// ...
onMute={(muted) => muteSession(wsId, session.sessionId, muted)}
```

## 6. Testing

- `store/workspaces.test.ts` — `muteSession` flips `muted` and persists via `persistSessions`; no-op if the session isn't found or already in the target state (mirror the existing `flagSession` test block).
- `lib/useNotificationWatcher.test.tsx` — a transition on a muted session produces no `push`, no toast, no system notification, no sound; a sibling unmuted session in the same workspace is unaffected (regression guard); a muted session inside a muted workspace still produces nothing (both gates independently sufficient).
- `components/SessionPane.test.tsx` — icon renders with the correct label/icon per `muted` state and calls `onMute` on click (mirror the existing Flag button test).
- `lib/sessionRestore.test.ts` — `muted` round-trips through `toBlueprint`/`rehydrate` (mirror the existing `flagged` coverage).

## Scope boundary / non-goals

- No Settings-screen list of muted sessions, no "muted" indicator inside the Notification Center panel itself — same scope boundary as the workspace-mute design.
- No change to the global `NotificationSettings` toggles or `shouldNotify` decision table — this is an independent, earlier gate, same as workspace mute.
- Session mute and workspace mute are independent and additive — no combined UI affordance (e.g. no "mute workspace and all its sessions" bulk action) beyond what already exists as two separate toggles.
