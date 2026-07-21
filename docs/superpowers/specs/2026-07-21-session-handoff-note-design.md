# Session handoff note — design

> Issue: [#178](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/178) · Date: 2026-07-21 · Status: approved, pre-implementation

## Goal

Let a user leave themselves a short note on a pane ("what's left, what to watch for"), persisted per-pane, shown again the next time that pane is viewed — without interrupting close. Scope is per-pane (matches today's `Session`-level state like `flagged`/`muted`), captured via a manual action available any time, not a close-time prompt.

## 1. Data model — `lib/workspaceTypes.ts`

Add `handoffNote?: string` to `Session`, alongside `flagged`/`muted`:

```ts
handoffNote?: string; // persisted to the restore blueprint; cleared as undefined (not "") to keep blueprints clean
```

Persisted to the restore blueprint in `lib/sessionRestore.ts`, mirroring the three existing `flagged` touch points:
- `RestorableNode`'s leaf variant: `handoffNote?: string;`
- `nodeToBlueprint`: `handoffNote: node.session.handoffNote,`
- `blueprintToNode` (via `makeLeaf`): `handoffNote: bp.handoffNote,`

## 2. Store action — `store/workspaces.ts`

`toggleSessionField` only handles boolean fields (`flagged`/`muted`), so `handoffNote` gets its own action rather than reusing it — same shape, string-valued:

```ts
setHandoffNote: (workspaceId: string, sessionId: string, note: string) => void;

// ...

setHandoffNote: (workspaceId, sessionId, note) => {
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout || !layout.root) return s;
    const next = note.trim() || undefined;
    const existing = findLeaf(layout.root, sessionId)?.session;
    if (!existing || existing.handoffNote === next) return s;
    const root = replaceSession(layout.root, sessionId, (sess) => ({ ...sess, handoffNote: next }));
    nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
    return { layouts: nextLayouts };
  });
  if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
},
```

Add `setHandoffNote` to the store's action-type block next to `flagSession`/`muteSession`.

## 3. UI — `components/SessionPane.tsx`

Add a `StickyNote` icon button to the pane header's icon-button row, next to the existing Flag/Mute buttons — same interaction pattern (`onFlag`/`onMute` props), plus one new prop:

```ts
onSetHandoffNote?: (note: string) => void;
```

Clicking the icon opens a small popover (radix `Popover`, consistent with other header affordances) containing a textarea pre-filled with `session.handoffNote ?? ""` and a Save button; saving calls `onSetHandoffNote(value)` and closes the popover. The icon itself gets a filled/active visual state when `session.handoffNote` is set (mirrors the Flag button's active-color convention), so a note's presence is visible without opening the popover.

## 4. Reopen banner — `components/SessionPane.tsx` (or a small new molecule `HandoffNoteBanner`)

A dismissible banner rendered above the terminal/content area when `session.handoffNote` is set. Dismissing hides the banner for the current render only (local `useState`, reset whenever the pane remounts/reactivates) — it does **not** clear `handoffNote`; the only way to clear the note is emptying it via the same popover editor. This means the banner reappears every time the pane is reopened (new mount, or switching tabs back to it) until the user explicitly clears the note — intentional, since it's a standing reminder rather than a one-shot toast.

New molecule `HandoffNoteBanner` (small, presentational: note text + dismiss button) keeps `SessionPane` from growing an inline block for this, consistent with one-component-per-file.

## 5. Wiring — `components/organisms/WorkspacePaneLayer.tsx`

Next to the existing `onFlag`/`onMute` wiring:

```tsx
onFlag={(flagged) => flagSession(wsId, session.sessionId, flagged)}
onMute={(muted) => muteSession(wsId, session.sessionId, muted)}
onSetHandoffNote={(note) => setHandoffNote(wsId, session.sessionId, note)}
```

## 6. Testing

- `store/workspaces.test.ts`: `setHandoffNote` sets/clears/trims the note and persists via `persistSessions`; no-op if the session isn't found or the value is unchanged (mirror `flagSession`'s test block).
- `lib/sessionRestore.test.ts`: `handoffNote` round-trips through `toBlueprint`/`rehydrate` (mirror the existing `flagged` coverage), and is omitted (not empty-string) when unset.
- `components/SessionPane.test.tsx`: icon shows active state when a note is set; opening the popover pre-fills existing text; saving calls `onSetHandoffNote`; clearing (empty save) calls it with `""`.
- `components/molecules/HandoffNoteBanner.test.tsx`: renders note text when present; dismiss hides it; doesn't render at all when there's no note.

## Scope boundary / non-goals

- No prompt-on-close flow — closing a pane/session never blocks or asks for a note.
- No per-workspace note (only per-pane), no backend/cross-machine sync (workspace state is local-only in the 1.x line — no backend exists yet to sync through).
- No auto-expiry/auto-clear of the note or the banner's dismissed state — both are session-local until the user acts.
