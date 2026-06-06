# WebGL renderer pool — design (#25)

## Problem

`attachWebglRenderer` attaches a fresh `WebglAddon` per `Terminal` mount. Hidden panes stay mounted (workspace switch uses `visibility:hidden`; fullscreen siblings use `display:none`) so their PTY/scrollback survive — but each also keeps a **live WebGL context**. WebView2/Chromium caps simultaneous contexts (~16); past that, new panes silently fall back to the slow DOM renderer or contexts thrash. Latent today, real once nested tiling (#9) raises pane counts.

## Approach — visibility-driven, bounded pool

A pane holds a WebGL context **only while visible**. Hidden panes release immediately, regardless of cap. A cap bounds the rare case of a single visible split larger than the cap (LRU by focus recency).

### `src/lib/rendererPool.ts` — pure, testable

`RendererPool(cap)` owns the bookkeeping; addon attach/dispose are injected as callbacks so the core has no DOM/xterm dependency.

- State: `visible: Set<key>`, `active: key[]` (MRU first, those holding an addon, `length ≤ cap`), `slots: Map<key, {onAcquire, onEvict}>`.
- `register(key, {onAcquire, onEvict})` / `unregister(key)` — lifecycle; unregister drops the key from all sets **without** firing `onEvict` (the terminal is tearing down its own addon).
- `acquire(key)` — pane became visible: add to `visible`, mark most-recently-used, `reconcile()`.
- `release(key)` — pane hidden: remove from `visible`; if active, `onEvict` and drop; `reconcile()`.
- `touch(key)` — focus: bump recency; `reconcile()`.
- `reconcile()` — activate the up-to-`cap` most-recently-used **visible** keys (`onAcquire` on newly-activated), evict the rest (`onEvict`). Hidden keys are never active.

Cap = **16** (practical WebView2 ceiling; since hidden panes already release, this only limits an absurdly large single-workspace split).

### Integration

- **`visible` prop** computed in `App.tsx` as `isActiveWs && !hidden`, threaded `App → SessionPane → Terminal` (added to `SessionPane`'s props + memo comparator).
- **`Terminal.tsx`**: on mount `register` a slot (`onAcquire` = existing `attachWebglRenderer(term)`, store the addon; `onEvict` = dispose the addon → xterm reverts to DOM). A `visible`-effect calls `acquire`/`release`. The existing `focus-terminal:<id>` handler + `onFocus` call `touch`. On unmount: `unregister` + dispose. The current unconditional `attachWebglRenderer` at mount is removed (now driven by `acquire`).
- Existing `onContextLoss → dispose` behaviour is unchanged.

## Testing

Pure `RendererPool` unit tests: hidden keys never active; all-visible-under-cap all active; visible > cap → only `cap` active, by recency; releasing a visible active promotes a waiting visible key; re-acquire after release re-fires `onAcquire`; `touch` reorders eviction; `unregister` does not fire `onEvict`; idempotent `acquire` of an already-active key.

## Out of scope

Terax-style slot recycling (serialize/restore terminal contents on reattach). We dispose and let xterm re-render from its existing buffer; no content migration.
