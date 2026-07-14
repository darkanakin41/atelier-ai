# Full custom top bar, replacing the OS title bar

## Problem

Atelier currently runs with the default native window decorations
(`decorations` is unset in `tauri.conf.json`, which defaults to `true`), so
Windows/macOS/Linux each draw their own title bar above the app's own
workspace header (`App.tsx`'s `<header>` inside the content `<section>`).
That header only ever spans the width of the content area — the `Sidebar`
sits to its left, starting at the very top of the window with nothing above
it — so today there are effectively two chrome rows stacked (native caption +
in-app header) and the sidebar's top edge doesn't line up with either.

The desired outcome: one full-width, custom-drawn top bar across the whole
window (matching the app's own dark/mono/crimson-accent aesthetic, not the
OS's), with the sidebar and content area both starting below it. No native
caption on any platform.

## Scope

Applies to Windows, macOS, and Linux uniformly — fully custom bar and window
controls on all three, no native traffic lights, no `titleBarStyle` overlay.

## Window config

`apps/desktop/src-tauri/tauri.conf.json`: add `"decorations": false` to the
`app.windows[0]` entry. This removes the native title bar on every platform.

## Permissions

`apps/desktop/src-tauri/capabilities/default.json`: window-state-mutating
commands are blocked by default in Tauri v2 even under `core:default`. Add,
alongside the existing permission list (not replacing it):

```json
"core:window:allow-close",
"core:window:allow-minimize",
"core:window:allow-toggle-maximize",
"core:window:allow-start-dragging",
"core:window:allow-is-maximized"
```

## Layout restructure

`App.tsx`'s top-level return currently is:

```tsx
<main className="flex h-screen bg-background">
  <Sidebar ... />
  {!sidebarCollapsed && <ResizeHandle ... />}
  <section className="relative flex flex-1 flex-col overflow-hidden">
    {/* SettingsScreen overlay */}
    <header className="flex items-center justify-between border-b border-border bg-card/60 px-4 py-2">
      {/* workspace name/folder, session action buttons, notifications, help */}
    </header>
    {/* terminal area + StatusBar */}
  </section>
</main>
```

This becomes an outer column, with the `<header>` hoisted out to span the
full window width:

```tsx
<main className="flex h-screen flex-col bg-background">
  <header data-tauri-drag-region className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-card/60 px-3">
    {/* left: brand + workspace name/folder (unchanged content) */}
    {/* right: existing session action buttons ... notifications ... help, then <WindowControls /> */}
  </header>
  <div className="flex flex-1 overflow-hidden">
    <Sidebar ... />
    {!sidebarCollapsed && <ResizeHandle ... />}
    <section className="relative flex flex-1 flex-col overflow-hidden">
      {/* SettingsScreen overlay */}
      {/* terminal area + StatusBar, unchanged */}
    </section>
  </div>
</main>
```

`Sidebar.tsx` is unchanged internally — it just renders one row lower.
`WindowControls` is appended as the last item in the header's existing
right-hand button group (after the keyboard-shortcuts help button).

## Drag region

`data-tauri-drag-region` goes directly on the `<header>` element itself, not
on a separate spacer div. Per Tauri's semantics, drag-start only fires when
the marked element is the exact `mousedown` target — descendant buttons
(session actions, `WindowControls`) keep receiving normal click events
without any extra per-child markup. Double-click-to-maximize on empty bar
space is native Tauri behavior tied to the attribute; no extra code needed.

## `WindowControls` molecule

New file: `apps/desktop/src/components/molecules/WindowControls.tsx`.
Combines three `Button` atoms into one reusable unit (molecule, per the
Atomic Design decision guide) — self-contained, no props:

- Three ghost icon buttons, same sizing as the header's existing buttons
  (`variant="ghost" size="icon-sm"`): minimize, maximize/restore, close.
- Icons: lucide `Minus` (minimize), `Square` when not maximized / a
  restore-style icon (overlapping-rectangles) when maximized, `X` (close).
- Owns `isMaximized` state locally: read once via `getCurrentWindow().isMaximized()`
  on mount, kept in sync via `getCurrentWindow().onResized(...)` (unlisten on
  unmount) so the icon swaps correctly whether maximize happens via this
  button, the drag-region double-click, or the OS window-snap gestures.
- Click handlers call `getCurrentWindow().minimize()`,
  `.toggleMaximize()`, `.close()` directly — no props, no store wiring.
- Close button gets a distinct hover treatment using the app's own accent
  (`bg-amber text-[oklch(0.1_0.01_17)]` on hover) rather than Windows' red —
  matches the app's aesthetic per the approved mockup, not OS convention.

## Testing

- `WindowControls.test.tsx`: mock `@tauri-apps/api/window`'s
  `getCurrentWindow` (`vi.hoisted` + a class-shaped mock exposing
  `minimize`/`toggleMaximize`/`close`/`isMaximized`/`onResized`, following
  the existing `LazyStore` mocking convention). Assert each button's click
  calls the corresponding window method; assert the maximize icon swaps
  after `isMaximized()` resolves `true` and after the `onResized` handler
  fires with a payload implying maximized; assert the `onResized` unlisten
  function is called on unmount.
- `App.test.tsx`: header renders with `data-tauri-drag-region` present;
  `WindowControls` renders inside the header's action-button group, after
  the shortcuts-help button.

## Out of scope

- No native traffic lights or `titleBarStyle: Overlay` on macOS — fully
  custom bar on every platform, per the approved design.
- No user-configurable bar height/density — fixed `h-9`, matching the
  existing header's visual weight.
- No changes to `Sidebar.tsx`'s internal layout, collapse behavior, or its
  own top-of-sidebar controls (collapse toggle, new-workspace button) —
  it simply renders below the new bar instead of at `y=0`.
- No change to the native window's minimum size, resize behavior, or the
  tray-based hide-on-close flow already in `lib.rs` — orthogonal to chrome.
