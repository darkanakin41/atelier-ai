# Full Custom Top Bar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the native OS title bar with a full-width, custom-drawn top bar (matching Atelier's own dark/mono/crimson aesthetic) on Windows, macOS, and Linux.

**Architecture:** Disable native window decorations in `tauri.conf.json`, grant the window-control permissions Tauri v2 blocks by default, hoist the existing workspace header out of the content section so it spans the full window width (sidebar moves below it), mark it as the drag region, and append a new `WindowControls` molecule (minimize/maximize/close) to its existing right-hand button group.

**Tech Stack:** Tauri 2 (Rust config/capabilities only, no new Rust code), React 19 + TypeScript, `@tauri-apps/api/window`, Tailwind v4, lucide-react, Vitest + Testing Library.

## Global Constraints

- Fully custom bar and window controls on **all platforms** (Windows, macOS, Linux) — no native traffic lights, no `titleBarStyle: Overlay`.
- Bar height is fixed at `h-9`; no user-configurable density.
- `Sidebar.tsx` internals are untouched — it renders one row lower, nothing else changes.
- Close button hover uses the app's own accent (`--amber`), not OS red convention.
- Every new module gets unit tests (project-wide rule, not spec-specific): mock `@tauri-apps/api/window` following the existing `vi.hoisted` + `vi.mock` pattern already used in `App.test.tsx` / `useNotificationWatcher.test.tsx` — not a class mock (that convention is reserved for `LazyStore`-style constructors, not this factory-function API).

---

## File Structure

- **Modify** `apps/desktop/src-tauri/tauri.conf.json` — add `"decorations": false`.
- **Modify** `apps/desktop/src-tauri/capabilities/default.json` — add the 5 window permissions custom controls need.
- **Create** `apps/desktop/src/components/molecules/WindowControls.tsx` — minimize/maximize-restore/close buttons, owns its own maximized-state tracking, no props.
- **Create** `apps/desktop/src/components/molecules/WindowControls.test.tsx` — unit tests for the above.
- **Modify** `apps/desktop/src/App.tsx` — hoist the workspace header to full width above a new `Sidebar`+content row, mark it as the drag region, append `<WindowControls />`.
- **Modify** `apps/desktop/src/App.test.tsx` — extend the existing `@tauri-apps/api/window` mock with the methods `WindowControls` calls, so mounting `App` doesn't throw.

---

### Task 1: Enable custom decorations and grant window-control permissions

**Files:**
- Modify: `apps/desktop/src-tauri/tauri.conf.json`
- Modify: `apps/desktop/src-tauri/capabilities/default.json`

**Interfaces:**
- Produces: `decorations: false` on the main window (no native caption on any platform) and the five `core:window:allow-*` permissions Task 2/3's JS calls (`minimize`, `toggleMaximize`, `close`, `startDragging` via `data-tauri-drag-region`, `isMaximized`) depend on at runtime.

- [ ] **Step 1: Add `decorations: false` to the window config**

Edit `apps/desktop/src-tauri/tauri.conf.json`. Current content (lines 12-20):

```json
  "app": {
    "windows": [
      {
        "title": "Atelier AI",
        "width": 800,
        "height": 600,
        "additionalBrowserArgs": "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion"
      }
    ],
```

Replace with:

```json
  "app": {
    "windows": [
      {
        "title": "Atelier AI",
        "width": 800,
        "height": 600,
        "decorations": false,
        "additionalBrowserArgs": "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion"
      }
    ],
```

- [ ] **Step 2: Verify the JSON is still valid**

Run: `node -e "JSON.parse(require('fs').readFileSync('apps/desktop/src-tauri/tauri.conf.json','utf8')); console.log('ok')"`
Expected: `ok`

- [ ] **Step 3: Add window-control permissions**

Edit `apps/desktop/src-tauri/capabilities/default.json`. Current content:

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Capability for the main window",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "core:window:allow-set-title",
    "core:window:allow-destroy",
    "core:webview:allow-create-webview-window",
    "opener:default",
    "dialog:default",
    "store:default",
    "clipboard-manager:allow-read-image",
    "clipboard-manager:allow-write-text",
    "notification:default",
    {
      "identifier": "http:default",
      "allow": [
        { "url": "http://localhost:*/*" },
        { "url": "http://127.0.0.1:*/*" },
        { "url": "https://*:*/*" }
      ]
    }
  ]
}
```

Replace the `permissions` array with (adds 5 entries after `core:window:allow-destroy`, everything else unchanged):

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Capability for the main window",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "core:window:allow-set-title",
    "core:window:allow-destroy",
    "core:window:allow-close",
    "core:window:allow-minimize",
    "core:window:allow-toggle-maximize",
    "core:window:allow-start-dragging",
    "core:window:allow-is-maximized",
    "core:webview:allow-create-webview-window",
    "opener:default",
    "dialog:default",
    "store:default",
    "clipboard-manager:allow-read-image",
    "clipboard-manager:allow-write-text",
    "notification:default",
    {
      "identifier": "http:default",
      "allow": [
        { "url": "http://localhost:*/*" },
        { "url": "http://127.0.0.1:*/*" },
        { "url": "https://*:*/*" }
      ]
    }
  ]
}
```

- [ ] **Step 4: Verify the JSON is still valid**

Run: `node -e "JSON.parse(require('fs').readFileSync('apps/desktop/src-tauri/capabilities/default.json','utf8')); console.log('ok')"`
Expected: `ok`

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/tauri.conf.json apps/desktop/src-tauri/capabilities/default.json
git commit -m "feat(desktop): disable native window decorations, grant window-control permissions"
```

---

### Task 2: `WindowControls` molecule

**Files:**
- Create: `apps/desktop/src/components/molecules/WindowControls.tsx`
- Test: `apps/desktop/src/components/molecules/WindowControls.test.tsx`

**Interfaces:**
- Consumes: `getCurrentWindow` from `@tauri-apps/api/window` (`minimize(): Promise<void>`, `toggleMaximize(): Promise<void>`, `close(): Promise<void>`, `isMaximized(): Promise<boolean>`, `onResized(handler): Promise<UnlistenFn>`); `Button` from `@/components/ui/button` (`variant`, `size`, `title`, `onClick`, `className`, `children` props, as already used throughout `App.tsx`).
- Produces: `WindowControls` — a zero-prop React component, default export not used (named export `WindowControls`), consumed by Task 3.

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/components/molecules/WindowControls.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const winApi = vi.hoisted(() => ({
  minimize: vi.fn(() => Promise.resolve()),
  toggleMaximize: vi.fn(() => Promise.resolve()),
  close: vi.fn(() => Promise.resolve()),
  isMaximized: vi.fn(() => Promise.resolve(false)),
  onResized: vi.fn(() => Promise.resolve(() => {})),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => winApi),
}));

import { WindowControls } from "./WindowControls";

describe("WindowControls", () => {
  beforeEach(() => {
    winApi.minimize.mockClear();
    winApi.toggleMaximize.mockClear();
    winApi.close.mockClear();
    winApi.isMaximized.mockReset().mockResolvedValue(false);
    winApi.onResized.mockReset().mockImplementation(() => Promise.resolve(() => {}));
  });

  it("calls minimize() when the minimize button is clicked", async () => {
    render(<WindowControls />);
    await userEvent.click(screen.getByTitle("Minimize"));
    expect(winApi.minimize).toHaveBeenCalledTimes(1);
  });

  it("calls toggleMaximize() when the maximize button is clicked", async () => {
    render(<WindowControls />);
    await userEvent.click(screen.getByTitle("Maximize"));
    expect(winApi.toggleMaximize).toHaveBeenCalledTimes(1);
  });

  it("calls close() when the close button is clicked", async () => {
    render(<WindowControls />);
    await userEvent.click(screen.getByTitle("Close"));
    expect(winApi.close).toHaveBeenCalledTimes(1);
  });

  it("shows Maximize initially, then Restore once isMaximized() resolves true", async () => {
    winApi.isMaximized.mockResolvedValue(true);
    render(<WindowControls />);
    expect(await screen.findByTitle("Restore")).toBeInTheDocument();
    expect(screen.queryByTitle("Maximize")).not.toBeInTheDocument();
  });

  it("swaps to Restore when onResized reports the window became maximized", async () => {
    let resizedHandler: (() => void) | undefined;
    winApi.onResized.mockImplementation((handler: () => void) => {
      resizedHandler = handler;
      return Promise.resolve(() => {});
    });
    render(<WindowControls />);
    expect(await screen.findByTitle("Maximize")).toBeInTheDocument();

    winApi.isMaximized.mockResolvedValue(true);
    await act(async () => {
      resizedHandler?.();
      await Promise.resolve();
    });
    expect(await screen.findByTitle("Restore")).toBeInTheDocument();
  });

  it("unlistens onResized on unmount", async () => {
    const unlisten = vi.fn();
    winApi.onResized.mockImplementation(() => Promise.resolve(unlisten));
    const { unmount } = render(<WindowControls />);
    await act(async () => { await Promise.resolve(); });
    unmount();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- WindowControls`
Expected: FAIL — `Failed to resolve import "./WindowControls"` (the component doesn't exist yet).

- [ ] **Step 3: Write the implementation**

Create `apps/desktop/src/components/molecules/WindowControls.tsx`:

```tsx
import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    let disposed = false;

    win.isMaximized().then(setMaximized);
    win.onResized(() => {
      win.isMaximized().then(setMaximized);
    }).then((fn) => {
      unlisten = fn;
      // Cleanup may run before this promise resolves; invoke the
      // freshly-resolved unlisten immediately so no listener leaks.
      if (disposed) fn();
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  return (
    <div className="flex items-center gap-0.5 pl-1">
      <Button
        variant="ghost"
        size="icon-sm"
        title="Minimize"
        onClick={() => void getCurrentWindow().minimize()}
      >
        <Minus className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        title={maximized ? "Restore" : "Maximize"}
        onClick={() => void getCurrentWindow().toggleMaximize()}
      >
        {maximized ? <Copy className="size-3.5" /> : <Square className="size-3.5" />}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        title="Close"
        className="hover:bg-amber hover:text-[oklch(0.1_0.01_17)]"
        onClick={() => void getCurrentWindow().close()}
      >
        <X className="size-4" />
      </Button>
    </div>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- WindowControls`
Expected: PASS — all 6 tests green.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/WindowControls.tsx apps/desktop/src/components/molecules/WindowControls.test.tsx
git commit -m "feat(desktop): add WindowControls molecule for the custom title bar"
```

---

### Task 3: Hoist the header into a full-width custom title bar

**Files:**
- Modify: `apps/desktop/src/App.tsx:405-533` (the `<main>` return block)
- Modify: `apps/desktop/src/App.test.tsx:8-15` (the `@tauri-apps/api/window` mock)

**Interfaces:**
- Consumes: `WindowControls` (Task 2) — imported and rendered with no props.
- Produces: no new exports; this is App's own top-level layout, nothing downstream depends on its internal structure beyond what already existed (`Sidebar`, `ResizeHandle`, `SettingsScreen`, terminal area, `StatusBar` all keep their existing props).

- [ ] **Step 1: Extend the `@tauri-apps/api/window` mock in `App.test.tsx` so mounting `App` doesn't throw**

`WindowControls` will now render inside every `App` test. Its `useEffect` calls `getCurrentWindow().isMaximized()` and `.onResized(...)`, which the current mock doesn't provide.

In `apps/desktop/src/App.test.tsx`, replace (lines 8-15):

```tsx
const winApi = vi.hoisted(() => ({ destroy: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => ({
    onFocusChanged: vi.fn(() => Promise.resolve(() => {})),
    setTitle: vi.fn(() => Promise.resolve()),
    destroy: winApi.destroy,
  })),
}));
```

with:

```tsx
const winApi = vi.hoisted(() => ({ destroy: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => ({
    onFocusChanged: vi.fn(() => Promise.resolve(() => {})),
    setTitle: vi.fn(() => Promise.resolve()),
    destroy: winApi.destroy,
    minimize: vi.fn(() => Promise.resolve()),
    toggleMaximize: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
    isMaximized: vi.fn(() => Promise.resolve(false)),
    onResized: vi.fn(() => Promise.resolve(() => {})),
  })),
}));
```

- [ ] **Step 2: Run the full App test suite to confirm it still passes before touching layout**

Run: `pnpm --filter @atelier/desktop test -- App.test`
Expected: PASS (mock extension is additive, no behavior changed yet).

- [ ] **Step 3: Write the new failing layout assertions**

Add a new `describe` block at the end of `apps/desktop/src/App.test.tsx` (append before the final closing of the file, following the file's existing top-level `describe`/`it` structure):

```tsx
describe("custom title bar", () => {
  it("renders the workspace header as the drag region, with WindowControls inside it", () => {
    render(<App />);
    const header = document.querySelector("header[data-tauri-drag-region]");
    expect(header).not.toBeNull();
    expect(header?.querySelector('button[title="Minimize"]')).not.toBeNull();
    expect(header?.querySelector('button[title="Maximize"]')).not.toBeNull();
    expect(header?.querySelector('button[title="Close"]')).not.toBeNull();
  });

  it("places WindowControls after the keyboard-shortcuts help button in DOM order", () => {
    render(<App />);
    const header = document.querySelector("header[data-tauri-drag-region]")!;
    const buttonTitles = Array.from(header.querySelectorAll("button")).map((b) => b.getAttribute("title"));
    const helpIdx = buttonTitles.indexOf("Keyboard shortcuts (?)");
    const minimizeIdx = buttonTitles.indexOf("Minimize");
    expect(helpIdx).toBeGreaterThanOrEqual(0);
    expect(minimizeIdx).toBeGreaterThan(helpIdx);
  });
});
```

Check the existing imports at the top of `App.test.tsx` already include `render` from `@testing-library/react` and a default import of `App` — if `App` isn't already imported (search the file for `import App from`), add `import App from "./App";` near the top with the other imports.

- [ ] **Step 4: Run the test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- App.test -t "custom title bar"`
Expected: FAIL — no `header[data-tauri-drag-region]` in the DOM yet (the header still exists but without the attribute, and without `WindowControls`).

- [ ] **Step 5: Restructure `App.tsx`'s return block**

In `apps/desktop/src/App.tsx`, add the import (alongside the other component imports near the top, e.g. after the `MachinePairingDialog` import):

```tsx
import { WindowControls } from "@/components/molecules/WindowControls";
```

Replace the return block. Current (lines 405-533):

```tsx
  return (
    <main className="flex h-screen bg-background">
      <Sidebar
        onNewWorkspace={deactivate}
        width={effectiveSidebarWidth}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onOpenSettings={(tab) => { setSettingsTab(tab ?? "general"); setSettingsOpen(true); }}
      />
      {!sidebarCollapsed && <ResizeHandle onResize={handleSidebarResize} />}

      <section className="relative flex flex-1 flex-col overflow-hidden">
        <div
          className={`absolute inset-0 z-40 transition-[opacity,transform] duration-150 ${settingsOpen ? "opacity-100 translate-y-0" : "opacity-0 pointer-events-none translate-y-2"}`}
          aria-hidden={!settingsOpen}
        >
          <SettingsScreen
            onClose={() => { setSettingsOpen(false); if (activeSessionId) window.dispatchEvent(new Event(`focus-terminal:${activeSessionId}`)); }}
            activeTab={settingsTab}
            onTabChange={setSettingsTab}
          />
        </div>
        {/* workspace header */}
        <header className="flex items-center justify-between border-b border-border bg-card/60 px-4 py-2">
          <div className="flex items-center gap-3">
            {activeWorkspace ? (
              <>
                <span className="font-mono text-xs font-semibold">{activeWorkspace.name}</span>
                <span className="hidden font-mono text-[10px] text-muted-foreground/50 sm:block">
                  {activeWorkspace.folder}
                </span>
              </>
            ) : (
              <span
                className="font-mono text-[10px] font-semibold tracking-[0.25em] uppercase"
                style={{ color: "var(--amber-dim)" }}
              >
                ATELIER
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {activeLayout && isWorkbenchSpace && (
              <>
                {canLaunchHere ? (
                  <>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title="New terminal session (Ctrl+Shift+S)"
                      onClick={() => activeId && addTerminalSession(activeId)}
                    >
                      <SquareTerminal className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title="New session (Ctrl+Shift+T)"
                      onClick={() => activeId && addSession(activeId)}
                    >
                      <Plus className="size-4" />
                    </Button>
                    {activeId && (
                      <LaunchPopover
                        agentId={activeWorkspace?.agentId ?? "claude"}
                        defaults={activeWorkspace?.launchDefaults ?? {}}
                        onLaunch={(opts) => addSession(activeId, opts)}
                        onSaveDefault={(opts) => updateLaunchDefaults(activeId, opts)}
                      />
                    )}
                  </>
                ) : homeMachine?.online ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="font-mono text-[10px] text-muted-foreground/60"
                    title={
                      machineId
                        ? `Trigger a session on ${homeMachine.name} and watch it from here`
                        : "This machine isn't paired yet — pair it to request a remote launch"
                    }
                    disabled={relayLaunching || !machineId}
                    onClick={() => void requestRemoteLaunch()}
                  >
                    <Radio className="size-3.5" />
                    {relayLaunching ? "Requesting…" : `Request remote launch (${homeMachine.name})`}
                  </Button>
                ) : (
                  <span
                    className="font-mono text-[10px] text-muted-foreground/60"
                    title={
                      homeMachine
                        ? `Homed on ${homeMachine.name} (offline) — launch from that machine`
                        : "Homed on another machine — launch from that machine"
                    }
                  >
                    Homed on {homeMachine?.name ?? "another machine"}
                  </span>
                )}
                {activeId && (
                  <WatchPopover
                    workspaceId={activeId}
                    onWatch={(sessionId) => addWatchSession(activeId, sessionId)}
                  />
                )}
              </>
            )}
            {isWorkbenchSpace && (
              <Button
                variant="ghost"
                size="icon-sm"
                title={panelCollapsed ? "Show panel" : "Hide panel"}
                onClick={() => setPanelCollapsed((c) => !c)}
              >
                {panelCollapsed ? <PanelRightOpen className="size-4" /> : <PanelRightClose className="size-4" />}
              </Button>
            )}
            <NotificationCenter />
            <Button
              variant="ghost"
              size="icon-sm"
              title="Keyboard shortcuts (?)"
              onClick={() => setShortcutsOpen(true)}
            >
              <CircleHelp className="size-4" />
            </Button>
          </div>
        </header>

        {/* terminal area */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#050811]">
```

... (unchanged middle content: the `!loaded` / launcher / `Object.entries(layouts).map(...)` block stays byte-for-byte identical) ...

```tsx
        </div>

          <StatusBar
            sessionCount={activeLayout ? collectLeaves(activeLayout.root).length : 0}
            activeModel={activeWorkspace?.launchDefaults?.model}
            backendConnected={backendOnline}
            backendConfigured={backendConfigured}
          />

        </div>
      </section>
    </main>
  );
```

New version — the header moves out and up, gains `data-tauri-drag-region` and `<WindowControls />`; `Sidebar` + `ResizeHandle` + `<section>` become siblings in a new row `<div>` below it:

```tsx
  return (
    <main className="flex h-screen flex-col bg-background">
      <header data-tauri-drag-region className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-card/60 px-3">
        <div className="flex items-center gap-3">
          {activeWorkspace ? (
            <>
              <span className="font-mono text-xs font-semibold">{activeWorkspace.name}</span>
              <span className="hidden font-mono text-[10px] text-muted-foreground/50 sm:block">
                {activeWorkspace.folder}
              </span>
            </>
          ) : (
            <span
              className="font-mono text-[10px] font-semibold tracking-[0.25em] uppercase"
              style={{ color: "var(--amber-dim)" }}
            >
              ATELIER
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {activeLayout && isWorkbenchSpace && (
            <>
              {canLaunchHere ? (
                <>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="New terminal session (Ctrl+Shift+S)"
                    onClick={() => activeId && addTerminalSession(activeId)}
                  >
                    <SquareTerminal className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="New session (Ctrl+Shift+T)"
                    onClick={() => activeId && addSession(activeId)}
                  >
                    <Plus className="size-4" />
                  </Button>
                  {activeId && (
                    <LaunchPopover
                      agentId={activeWorkspace?.agentId ?? "claude"}
                      defaults={activeWorkspace?.launchDefaults ?? {}}
                      onLaunch={(opts) => addSession(activeId, opts)}
                      onSaveDefault={(opts) => updateLaunchDefaults(activeId, opts)}
                    />
                  )}
                </>
              ) : homeMachine?.online ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="font-mono text-[10px] text-muted-foreground/60"
                  title={
                    machineId
                      ? `Trigger a session on ${homeMachine.name} and watch it from here`
                      : "This machine isn't paired yet — pair it to request a remote launch"
                  }
                  disabled={relayLaunching || !machineId}
                  onClick={() => void requestRemoteLaunch()}
                >
                  <Radio className="size-3.5" />
                  {relayLaunching ? "Requesting…" : `Request remote launch (${homeMachine.name})`}
                </Button>
              ) : (
                <span
                  className="font-mono text-[10px] text-muted-foreground/60"
                  title={
                    homeMachine
                      ? `Homed on ${homeMachine.name} (offline) — launch from that machine`
                      : "Homed on another machine — launch from that machine"
                  }
                >
                  Homed on {homeMachine?.name ?? "another machine"}
                </span>
              )}
              {activeId && (
                <WatchPopover
                  workspaceId={activeId}
                  onWatch={(sessionId) => addWatchSession(activeId, sessionId)}
                />
              )}
            </>
          )}
          {isWorkbenchSpace && (
            <Button
              variant="ghost"
              size="icon-sm"
              title={panelCollapsed ? "Show panel" : "Hide panel"}
              onClick={() => setPanelCollapsed((c) => !c)}
            >
              {panelCollapsed ? <PanelRightOpen className="size-4" /> : <PanelRightClose className="size-4" />}
            </Button>
          )}
          <NotificationCenter />
          <Button
            variant="ghost"
            size="icon-sm"
            title="Keyboard shortcuts (?)"
            onClick={() => setShortcutsOpen(true)}
          >
            <CircleHelp className="size-4" />
          </Button>
          <WindowControls />
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          onNewWorkspace={deactivate}
          width={effectiveSidebarWidth}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          onOpenSettings={(tab) => { setSettingsTab(tab ?? "general"); setSettingsOpen(true); }}
        />
        {!sidebarCollapsed && <ResizeHandle onResize={handleSidebarResize} />}

        <section className="relative flex flex-1 flex-col overflow-hidden">
          <div
            className={`absolute inset-0 z-40 transition-[opacity,transform] duration-150 ${settingsOpen ? "opacity-100 translate-y-0" : "opacity-0 pointer-events-none translate-y-2"}`}
            aria-hidden={!settingsOpen}
          >
            <SettingsScreen
              onClose={() => { setSettingsOpen(false); if (activeSessionId) window.dispatchEvent(new Event(`focus-terminal:${activeSessionId}`)); }}
              activeTab={settingsTab}
              onTabChange={setSettingsTab}
            />
          </div>

          {/* terminal area */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#050811]">
```

... (unchanged middle content: the `!loaded` / launcher / `Object.entries(layouts).map(...)` block stays byte-for-byte identical) ...

```tsx
          </div>

            <StatusBar
              sessionCount={activeLayout ? collectLeaves(activeLayout.root).length : 0}
              activeModel={activeWorkspace?.launchDefaults?.model}
              backendConnected={backendOnline}
              backendConfigured={backendConfigured}
            />

          </div>
        </section>
      </div>
    </main>
  );
```

Note the indentation shift: everything that was inside `<section>` (the settings overlay, terminal area, `StatusBar`) is now one level deeper since `<section>` itself moved one level deeper (into the new row `<div>`). Re-indent the untouched middle block to match when applying this edit — content is unchanged, only indentation.

- [ ] **Step 6: Run the test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- App.test`
Expected: PASS — full suite, including the two new "custom title bar" tests.

- [ ] **Step 7: Typecheck**

Run: `pnpm -r typecheck`
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/App.tsx apps/desktop/src/App.test.tsx
git commit -m "feat(desktop): hoist workspace header into a full-width custom title bar"
```

---

## Self-Review Notes

- **Spec coverage:** window config (Task 1) ✓; permissions (Task 1) ✓; layout restructure with full-width bar, sidebar below it (Task 3) ✓; drag region on the `<header>` itself, not a spacer (Task 3) ✓; `WindowControls` molecule with icon choices, close-hover accent, maximize/restore state tracking via `isMaximized`+`onResized` (Task 2) ✓; `WindowControls` appended after the help button (Task 3) ✓; testing section from the spec — `WindowControls.test.tsx` mock/assertions (Task 2) and `App.test.tsx` drag-region/ordering assertions (Task 3) ✓. Spec's "Out of scope" items (macOS overlay, configurable height, `Sidebar` internals, tray/close-to-hide flow) have no corresponding tasks, correctly.
- **Placeholder scan:** no TBD/TODO; every step shows literal code or an exact command with expected output.
- **Type consistency:** `WindowControls` — zero props, `WindowControls` named export — used identically in Task 2's test (`<WindowControls />`) and Task 3's `App.tsx` usage (`<WindowControls />`). Mock shape (`minimize`, `toggleMaximize`, `close`, `isMaximized`, `onResized`) matches between `WindowControls.test.tsx` (Task 2) and `App.test.tsx`'s extended mock (Task 3) and the real calls inside `WindowControls.tsx`.
