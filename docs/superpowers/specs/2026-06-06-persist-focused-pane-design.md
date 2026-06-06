# Persist the focused pane — design

> Issue: [#11](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/11) · Date: 2026-06-06 · Status: approved · Builds on #6

## Goal

Make session restore reopen the pane you were last *looking at*, not just the last *structurally edited* one. Today `focusSession` updates the live `activeSessionId` but never persists, so the restored `activeIndex` only reflects add/close/rename/reorder/setDirection. Persist focus changes — without writing to disk on every click.

## Approach: debounced persist

`focusSession` keeps setting `activeSessionId` immediately (UI is unaffected), and additionally schedules a **trailing-debounced** `persistSessions`. Rapid pane-switching coalesces into a single write that captures the final active pane.

- `FOCUS_PERSIST_DEBOUNCE_MS = 800`.
- A module-level timer in `store/workspaces.ts` and a `scheduleFocusPersist(get)` helper: clears any pending timer, then sets one that calls `persistSessions(get().layouts, get().restorable)` on fire (reading latest state).
- `focusSession` calls `scheduleFocusPersist(get)` after its `set`.

No other change is needed: `toBlueprint` already derives `activeIndex` from the current `activeSessionId`, and `rehydrate` already maps `activeIndex` → active pane on restore (both covered by #6 tests). Structural mutations still persist immediately as before; this only adds a debounced write for focus-only changes.

## Edge cases

- **Quit within the 800 ms window** → the last focus change isn't persisted; restore falls back to the last structural active (today's behavior). Accepted — no flush-on-unload (YAGNI).
- A structural action firing during the debounce window persists immediately (also captures the active pane); the trailing focus write is harmless (writes the same state).

## Testing

`store/workspaces.test.ts`, with fake timers:
- `focusSession` does **not** write `saved-sessions` synchronously; advancing past `FOCUS_PERSIST_DEBOUNCE_MS` writes it once, and the written blueprint's `activeIndex` matches the focused pane.
- Rapid `focusSession` calls within the window produce a **single** coalesced write (assert the write count / last write reflects the final focus).

## Out of scope

Flush-on-quit; persisting focus across the backend; any change to `rehydrate`/`toBlueprint` (already handle `activeIndex`).
