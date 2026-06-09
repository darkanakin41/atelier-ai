# Web Preview Pane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an in-app web preview tab to the WorkspacePanel that auto-detects local dev server URLs from terminal output and renders them via a native Tauri child WebView2.

**Architecture:** A pure `detectDevServer` helper scans PTY output chunks for `localhost`/`127.0.0.1` URLs and dispatches to the Zustand workspace store. The store fires a sonner toast on detection and persists the active preview URL per workspace. The `WorkspacePanel` gains a fourth "preview" tab hosting a `PreviewTabBody` organism that uses a `ResizeObserver` to keep a native Tauri child webview (`preview_open` / `preview_resize` / `preview_close` Rust commands) bounds-synced with its DOM anchor div.

**Tech Stack:** TypeScript · React 19 · Zustand · Sonner · Tauri 2 / Rust · WebView2 (Windows)

---

## File Map

| File | Action | Purpose |
|---|---|---|
| `apps/desktop/src/lib/devServerDetector.ts` | **Create** | Pure URL detection helper |
| `apps/desktop/src/lib/devServerDetector.test.ts` | **Create** | Unit tests for detector |
| `apps/desktop/src/store/workspaces.ts` | **Modify** | Add `preview` to `Workspace`, `previewDetections` ephemeral state, 3 new actions |
| `apps/desktop/src/store/workspaces.test.ts` | **Modify** | Tests for new store actions |
| `apps/desktop/src/lib/usePtySession.ts` | **Modify** | Call `detectDevServer` in `onData` |
| `apps/desktop/src-tauri/src/commands/preview.rs` | **Create** | `preview_open`, `preview_resize`, `preview_close` Rust commands |
| `apps/desktop/src-tauri/src/lib.rs` | **Modify** | Register `PreviewState`, add 3 commands to handler |
| `apps/desktop/src-tauri/Cargo.toml` | **Modify** | Add `url = "2"` dependency |
| `apps/desktop/src/components/organisms/PreviewTabBody.tsx` | **Create** | URL bar + detection banner + ResizeObserver webview anchor |
| `apps/desktop/src/components/organisms/PreviewTabBody.test.tsx` | **Create** | Component unit tests |
| `apps/desktop/src/components/WorkspacePanel.tsx` | **Modify** | Add "preview" tab button with badge + conditional `PreviewTabBody` + auto-switch effect |

---

## Task 1: Detection Helper (TDD)

**Files:**
- Create: `apps/desktop/src/lib/devServerDetector.ts`
- Create: `apps/desktop/src/lib/devServerDetector.test.ts`

- [ ] **Step 1.1 — Write the failing tests**

Create `apps/desktop/src/lib/devServerDetector.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { detectDevServer } from "./devServerDetector";

describe("detectDevServer", () => {
  it("detects Vite format", () => {
    expect(detectDevServer("  ➜  Local: http://localhost:5173/")).toBe("http://localhost:5173");
  });

  it("detects Next.js format", () => {
    expect(detectDevServer("ready - started server on 0.0.0.0:3000, url: http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("detects CRA format", () => {
    expect(detectDevServer("Local:            http://localhost:3000/")).toBe("http://localhost:3000");
  });

  it("detects 127.0.0.1 variant", () => {
    expect(detectDevServer("Server running at http://127.0.0.1:8080")).toBe("http://127.0.0.1:8080");
  });

  it("returns null for plain output", () => {
    expect(detectDevServer("compiling... done in 1.2s")).toBeNull();
  });

  it("returns null for partial URL that does not match pattern", () => {
    expect(detectDevServer("Local: http://localh")).toBeNull();
  });
});
```

- [ ] **Step 1.2 — Run tests to confirm they fail**

```
cd apps/desktop
pnpm vitest run src/lib/devServerDetector.test.ts
```

Expected: 6 failures — `devServerDetector` module not found.

- [ ] **Step 1.3 — Implement the helper**

Create `apps/desktop/src/lib/devServerDetector.ts`:

```ts
const PATTERN = /https?:\/\/(localhost|127\.0\.0\.1):\d+/;

export function detectDevServer(text: string): string | null {
  const match = PATTERN.exec(text);
  return match ? match[0] : null;
}
```

- [ ] **Step 1.4 — Run tests to confirm they pass**

```
cd apps/desktop
pnpm vitest run src/lib/devServerDetector.test.ts
```

Expected: 6 passing.

- [ ] **Step 1.5 — Commit**

```
git add apps/desktop/src/lib/devServerDetector.ts apps/desktop/src/lib/devServerDetector.test.ts
git commit -m "feat(preview): add dev server URL detection helper"
```

---

## Task 2: Workspace Store Preview State (TDD)

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts`
- Modify: `apps/desktop/src/store/workspaces.test.ts`

- [ ] **Step 2.1 — Write the failing store tests**

Add these blocks to `apps/desktop/src/store/workspaces.test.ts`. Insert them after the existing imports and `vi.mock` calls, before the first `describe`:

First, add the sonner mock after the existing `vi.mock` calls at the top of the file:

```ts
const { mockToast } = vi.hoisted(() => ({ mockToast: vi.fn() }));
vi.mock("sonner", () => ({ toast: mockToast }));
```

Then add a new `describe` block at the end of the file:

```ts
describe("preview actions", () => {
  beforeEach(() => {
    mockGet.mockResolvedValue(null);
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    mockToast.mockReset();
    useWorkspaces.setState({
      workspaces: [
        {
          id: "ws-1",
          type: "workbench" as const,
          name: "My Project",
          folder: "/home/user/project",
          agentId: "claude" as const,
          createdAt: Date.now(),
          sessionCount: 0,
        },
      ],
      history: [],
      activeId: undefined,
      layouts: {},
      restorable: {},
      loaded: true,
      pendingSync: [],
      previewDetections: {},
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
  });

  describe("setDetectedPreviewUrl", () => {
    it("sets detectedUrl in previewDetections", () => {
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      expect(useWorkspaces.getState().previewDetections["ws-1"]).toBe("http://localhost:5173");
    });

    it("fires a toast with the detected URL", () => {
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      expect(mockToast).toHaveBeenCalledOnce();
      const [msg, opts] = mockToast.mock.calls[0];
      expect(msg).toContain("Dev server detected");
      expect(opts.action.label).toBe("Open preview");
    });

    it("is a no-op when the same URL is already detected (no duplicate toast)", () => {
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      expect(mockToast).toHaveBeenCalledOnce();
    });
  });

  describe("openPreview", () => {
    it("persists preview.url on the workspace", async () => {
      await useWorkspaces.getState().openPreview("ws-1", "http://localhost:5173");
      const ws = useWorkspaces.getState().workspaces.find((w) => w.id === "ws-1");
      expect(ws?.preview?.url).toBe("http://localhost:5173");
    });

    it("calls store.set and store.save to persist", async () => {
      await useWorkspaces.getState().openPreview("ws-1", "http://localhost:5173");
      expect(mockSet).toHaveBeenCalledWith("workspaces", expect.arrayContaining([
        expect.objectContaining({ id: "ws-1", preview: { url: "http://localhost:5173" } }),
      ]));
      expect(mockSave).toHaveBeenCalled();
    });

    it("clears previewDetections for the workspace", async () => {
      useWorkspaces.setState({
        previewDetections: { "ws-1": "http://localhost:5173" },
      } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
      await useWorkspaces.getState().openPreview("ws-1", "http://localhost:5173");
      expect(useWorkspaces.getState().previewDetections["ws-1"]).toBeUndefined();
    });
  });

  describe("closePreview", () => {
    it("removes preview from the workspace", async () => {
      useWorkspaces.setState({
        workspaces: [
          {
            id: "ws-1",
            type: "workbench" as const,
            name: "My Project",
            folder: "/home/user/project",
            agentId: "claude" as const,
            createdAt: Date.now(),
            sessionCount: 0,
            preview: { url: "http://localhost:5173" },
          },
        ],
      } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
      await useWorkspaces.getState().closePreview("ws-1");
      const ws = useWorkspaces.getState().workspaces.find((w) => w.id === "ws-1");
      expect(ws?.preview).toBeUndefined();
    });

    it("calls store.set and store.save to persist", async () => {
      await useWorkspaces.getState().closePreview("ws-1");
      expect(mockSet).toHaveBeenCalled();
      expect(mockSave).toHaveBeenCalled();
    });

    it("clears previewDetections for the workspace", async () => {
      useWorkspaces.setState({
        previewDetections: { "ws-1": "http://localhost:5173" },
      } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
      await useWorkspaces.getState().closePreview("ws-1");
      expect(useWorkspaces.getState().previewDetections["ws-1"]).toBeUndefined();
    });
  });
});
```

- [ ] **Step 2.2 — Run tests to confirm they fail**

```
cd apps/desktop
pnpm vitest run src/store/workspaces.test.ts
```

Expected: new `preview actions` describe block fails — `previewDetections` not on state, actions not defined.

- [ ] **Step 2.3 — Extend the `Workspace` type**

In `apps/desktop/src/store/workspaces.ts`, add `preview` to the `Workspace` type (around line 19):

```ts
export type Workspace = {
  id: string;
  type: "workbench" | "board";
  name: string;
  folder: string;
  agentId: AgentId;
  remoteHost?: string;
  env?: Record<string, string>;
  launchDefaults?: LaunchOptions;
  board?: BoardDescriptor;
  preview?: { url: string };   // ← add this line
  createdAt: number;
  lastOpenedAt?: number;
  sessionCount: number;
};
```

- [ ] **Step 2.4 — Add `previewDetections` and new actions to the `State` type**

In `apps/desktop/src/store/workspaces.ts`, extend the `State` type (around line 76). Add after `pendingSync: string[];`:

```ts
  previewDetections: Record<string, string>;
  setDetectedPreviewUrl: (workspaceId: string, url: string) => void;
  openPreview: (workspaceId: string, url: string) => Promise<void>;
  closePreview: (workspaceId: string) => Promise<void>;
```

- [ ] **Step 2.5 — Add `sonner` import**

At the top of `apps/desktop/src/store/workspaces.ts`, add:

```ts
import { toast } from "sonner";
```

- [ ] **Step 2.6 — Implement the new state and actions in `useWorkspaces`**

In `apps/desktop/src/store/workspaces.ts`, inside the `create<State>((set, get) => ({` block (around line 273), add these fields after `pendingSync: [],`:

```ts
  previewDetections: {},

  setDetectedPreviewUrl: (workspaceId, url) => {
    if (get().previewDetections[workspaceId] === url) return;
    set({ previewDetections: { ...get().previewDetections, [workspaceId]: url } });
    toast(`Dev server detected — ${url.replace("http://", "")}`, {
      action: {
        label: "Open preview",
        onClick: () => useWorkspaces.getState().openPreview(workspaceId, url),
      },
    });
  },

  openPreview: async (workspaceId, url) => {
    const workspaces = get().workspaces.map((ws) =>
      ws.id === workspaceId ? { ...ws, preview: { url } } : ws,
    );
    const previewDetections = { ...get().previewDetections };
    delete previewDetections[workspaceId];
    set({ workspaces, previewDetections });
    await persistCache(workspaces);
  },

  closePreview: async (workspaceId) => {
    const workspaces = get().workspaces.map((ws) => {
      if (ws.id !== workspaceId) return ws;
      const { preview: _removed, ...rest } = ws;
      return rest as Workspace;
    });
    const previewDetections = { ...get().previewDetections };
    delete previewDetections[workspaceId];
    set({ workspaces, previewDetections });
    await persistCache(workspaces);
  },
```

Also update the `reset()` helper in the test file to include `previewDetections: {}` (if the test file has a `reset()` function that calls `useWorkspaces.setState`). Check `workspaces.test.ts` around line 50 — if `reset()` exists, add `previewDetections: {},` to the object passed to `setState`.

- [ ] **Step 2.7 — Run tests to confirm they pass**

```
cd apps/desktop
pnpm vitest run src/store/workspaces.test.ts
```

Expected: all tests passing including the new `preview actions` describe block.

- [ ] **Step 2.8 — Commit**

```
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(preview): add preview state and actions to workspace store"
```

---

## Task 3: usePtySession Integration

**Files:**
- Modify: `apps/desktop/src/lib/usePtySession.ts`

- [ ] **Step 3.1 — Add imports to `usePtySession.ts`**

At the top of `apps/desktop/src/lib/usePtySession.ts`, add these two imports (after existing imports):

```ts
import { detectDevServer } from "./devServerDetector";
import { useWorkspaces } from "@/store/workspaces";
```

- [ ] **Step 3.2 — Call `detectDevServer` inside `onData`**

In `apps/desktop/src/lib/usePtySession.ts`, inside the `onData` callback (currently around line 83), after `streamer.forward(bytes);` and the `scheduleClassify` call, add:

```ts
      if (options.workspaceId) {
        const text = new TextDecoder().decode(bytes);
        const detected = detectDevServer(text);
        if (detected) useWorkspaces.getState().setDetectedPreviewUrl(options.workspaceId, detected);
      }
```

The full updated `onData` callback (for reference) should look like:

```ts
      const onData = (bytes: Uint8Array) => {
        if (disposed) return;
        term.write(bytes);
        streamer.forward(bytes);
        if (!options.deterministic) scheduleClassify();
        if (options.workspaceId) {
          const text = new TextDecoder().decode(bytes);
          const detected = detectDevServer(text);
          if (detected) useWorkspaces.getState().setDetectedPreviewUrl(options.workspaceId, detected);
        }
      };
```

- [ ] **Step 3.3 — Run typecheck**

```
cd apps/desktop
pnpm typecheck
```

Expected: no errors.

- [ ] **Step 3.4 — Commit**

```
git add apps/desktop/src/lib/usePtySession.ts
git commit -m "feat(preview): detect dev server URLs from PTY output"
```

---

## Task 4: Rust Preview Commands

**Files:**
- Modify: `apps/desktop/src-tauri/Cargo.toml`
- Create: `apps/desktop/src-tauri/src/commands/preview.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs`

- [ ] **Step 4.1 — Add `url` dependency to Cargo.toml**

In `apps/desktop/src-tauri/Cargo.toml`, add to `[dependencies]`:

```toml
url = "2"
```

- [ ] **Step 4.2 — Check that a `commands/` module directory exists**

Run:
```
ls apps/desktop/src-tauri/src/commands/
```

If the directory doesn't exist, create it:
```
mkdir apps/desktop/src-tauri/src/commands
touch apps/desktop/src-tauri/src/commands/mod.rs
```

If `commands/mod.rs` exists, check its contents before editing. If there's already a `pub mod pty;` line there, just add the new module alongside it.

- [ ] **Step 4.3 — Create `preview.rs`**

Create `apps/desktop/src-tauri/src/commands/preview.rs`:

```rust
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, Webview, WebviewBuilder, WebviewUrl};
use url::Url;

pub struct PreviewState(pub Mutex<HashMap<String, Webview<tauri::Wry>>>);

impl Default for PreviewState {
    fn default() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
}

fn lock(
    state: &PreviewState,
) -> std::sync::MutexGuard<'_, HashMap<String, Webview<tauri::Wry>>> {
    state.0.lock().unwrap_or_else(|e| e.into_inner())
}

#[tauri::command]
pub fn preview_open(
    app: AppHandle,
    state: State<'_, PreviewState>,
    id: String,
    url: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;

    // Close any existing preview for this workspace before opening a new one.
    if let Some(existing) = lock(&state).remove(&id) {
        let _ = existing.close();
    }

    let webview = window
        .add_child(
            WebviewBuilder::new(format!("preview-{id}"), WebviewUrl::External(parsed)),
            tauri::LogicalPosition::new(x, y),
            tauri::LogicalSize::new(w, h),
        )
        .map_err(|e| e.to_string())?;

    lock(&state).insert(id, webview);
    Ok(())
}

#[tauri::command]
pub fn preview_resize(
    state: State<'_, PreviewState>,
    id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<(), String> {
    if let Some(webview) = lock(&state).get(&id) {
        webview
            .set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
        webview
            .set_size(tauri::LogicalSize::new(w, h))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn preview_close(state: State<'_, PreviewState>, id: String) -> Result<(), String> {
    if let Some(webview) = lock(&state).remove(&id) {
        let _ = webview.close();
    }
    Ok(())
}
```

- [ ] **Step 4.4 — Register the module and commands in `lib.rs`**

Open `apps/desktop/src-tauri/src/lib.rs`. Find where the existing commands module is declared (look for `mod commands` or similar). Add `preview` to the module list, register `PreviewState`, and add the three commands to `generate_handler!`.

If commands are in a `commands` module with a `mod.rs`, add to `commands/mod.rs`:
```rust
pub mod preview;
```

If commands are declared directly in `lib.rs` (e.g., `mod pty;`), add:
```rust
mod preview;
use preview::PreviewState;
```

In the `.manage(...)` chain of `tauri::Builder`, add:
```rust
.manage(commands::preview::PreviewState::default())
```
(or `PreviewState::default()` depending on the module path — match the existing pattern in `lib.rs`).

In `tauri::generate_handler![...]`, add:
```rust
commands::preview::preview_open,
commands::preview::preview_resize,
commands::preview::preview_close,
```

- [ ] **Step 4.5 — Build to verify Rust compilation**

```
cd apps/desktop
pnpm tauri build --debug 2>&1 | tail -30
```

Or for a faster check:
```
cd apps/desktop/src-tauri
cargo check 2>&1
```

Expected: compiles without errors. If `Webview<tauri::Wry>` doesn't resolve, try `tauri::WebviewWindow<tauri::Wry>` — check what `add_child` returns in your Tauri version with `cargo doc --open`.

- [ ] **Step 4.6 — Commit**

```
git add apps/desktop/src-tauri/Cargo.toml apps/desktop/src-tauri/src/commands/preview.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(preview): add Rust child webview commands"
```

---

## Task 5: PreviewTabBody Component (TDD)

**Files:**
- Create: `apps/desktop/src/components/organisms/PreviewTabBody.test.tsx`
- Create: `apps/desktop/src/components/organisms/PreviewTabBody.tsx`

- [ ] **Step 5.1 — Write the failing component tests**

Create `apps/desktop/src/components/organisms/PreviewTabBody.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PreviewTabBody } from "./PreviewTabBody";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

// ResizeObserver is not available in jsdom
global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const baseProps = {
  workspaceId: "ws-1",
  url: "http://localhost:5173",
  detectedUrl: null,
  onOpenUrl: vi.fn(),
  onClose: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PreviewTabBody", () => {
  it("renders the active URL in the URL bar input", () => {
    render(<PreviewTabBody {...baseProps} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    expect(input).toHaveValue("http://localhost:5173");
  });

  it("does not show detection banner when detectedUrl is null", () => {
    render(<PreviewTabBody {...baseProps} detectedUrl={null} />);
    expect(screen.queryByText(/dev server detected/i)).not.toBeInTheDocument();
  });

  it("does not show detection banner when detectedUrl equals url", () => {
    render(<PreviewTabBody {...baseProps} detectedUrl="http://localhost:5173" />);
    expect(screen.queryByText(/dev server detected/i)).not.toBeInTheDocument();
  });

  it("shows detection banner when detectedUrl differs from url", () => {
    render(<PreviewTabBody {...baseProps} url={null} detectedUrl="http://localhost:5173" />);
    expect(screen.getByText(/dev server detected/i)).toBeInTheDocument();
    expect(screen.getByText(/localhost:5173/)).toBeInTheDocument();
  });

  it("calls onOpenUrl with detectedUrl when banner Open button is clicked", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewTabBody {...baseProps} url={null} detectedUrl="http://localhost:5173" onOpenUrl={onOpenUrl} />);
    fireEvent.click(screen.getByRole("button", { name: /open/i }));
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:5173");
  });

  it("calls onOpenUrl when Enter is pressed in the URL input", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewTabBody {...baseProps} onOpenUrl={onOpenUrl} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    fireEvent.change(input, { target: { value: "http://localhost:3000" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:3000");
  });

  it("calls onClose when the close button is clicked", () => {
    const onClose = vi.fn();
    render(<PreviewTabBody {...baseProps} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /close preview/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it("calls invoke preview_open when a url is provided", () => {
    render(<PreviewTabBody {...baseProps} />);
    expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.objectContaining({
      id: "ws-1",
      url: "http://localhost:5173",
    }));
  });

  it("calls invoke preview_close on unmount", () => {
    const { unmount } = render(<PreviewTabBody {...baseProps} />);
    unmount();
    expect(mockInvoke).toHaveBeenCalledWith("preview_close", { id: "ws-1" });
  });
});
```

- [ ] **Step 5.2 — Run tests to confirm they fail**

```
cd apps/desktop
pnpm vitest run src/components/organisms/PreviewTabBody.test.tsx
```

Expected: failures — `PreviewTabBody` module not found.

- [ ] **Step 5.3 — Implement `PreviewTabBody`**

Create `apps/desktop/src/components/organisms/PreviewTabBody.tsx`:

```tsx
import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";

type Props = {
  workspaceId: string;
  url: string | null;
  detectedUrl: string | null;
  onOpenUrl: (url: string) => void;
  onClose: () => void;
};

export function PreviewTabBody({ workspaceId, url, detectedUrl, onOpenUrl, onClose }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = panelRef.current;
    if (!el || !url) return;

    let opened = false;

    const sendBounds = () => {
      const rect = el.getBoundingClientRect();
      const bounds = { id: workspaceId, x: rect.left, y: rect.top, w: rect.width, h: rect.height };
      if (!opened) {
        invoke("preview_open", { ...bounds, url }).catch(() => {});
        opened = true;
      } else {
        invoke("preview_resize", bounds).catch(() => {});
      }
    };

    const ro = new ResizeObserver(sendBounds);
    ro.observe(el);
    sendBounds();

    return () => {
      ro.disconnect();
      invoke("preview_close", { id: workspaceId }).catch(() => {});
    };
  }, [workspaceId, url]);

  const showBanner = detectedUrl !== null && detectedUrl !== url;

  return (
    <div className="flex h-full flex-col">
      {/* URL bar */}
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
        <button
          type="button"
          onClick={() => { if (inputRef.current) onOpenUrl(inputRef.current.value); }}
          className="text-muted-foreground/40 transition-colors hover:text-foreground"
          title="Reload"
          aria-label="Reload preview"
        >
          <span className="text-[10px]">⟳</span>
        </button>
        <input
          ref={inputRef}
          id={`preview-url-${workspaceId}`}
          aria-label="Preview URL"
          defaultValue={url ?? ""}
          placeholder="http://localhost:3000"
          onKeyDown={(e) => { if (e.key === "Enter") onOpenUrl(e.currentTarget.value); }}
          className="min-w-0 flex-1 bg-transparent font-mono text-[9px] text-foreground outline-none placeholder:text-muted-foreground/30"
        />
        <button
          type="button"
          onClick={onClose}
          className="text-muted-foreground/40 transition-colors hover:text-destructive/60"
          title="Close preview"
          aria-label="Close preview"
        >
          <span className="text-[10px]">✕</span>
        </button>
      </div>

      {/* Detection banner */}
      {showBanner && (
        <div className="flex shrink-0 items-center gap-2 border-b border-green-900/40 bg-green-950/30 px-2 py-1">
          <span
            className="size-1.5 shrink-0 rounded-full bg-green-400"
            style={{ boxShadow: "0 0 4px #4ade80" }}
          />
          <span className="flex-1 truncate font-mono text-[9px] text-green-400">
            Dev server detected — {detectedUrl!.replace("http://", "")}
          </span>
          <button
            type="button"
            onClick={() => onOpenUrl(detectedUrl!)}
            className="font-mono text-[9px] text-green-300 underline hover:text-green-100"
            aria-label={`Open ${detectedUrl}`}
          >
            Open
          </button>
        </div>
      )}

      {/* WebView2 anchor — the native child webview overlays this div */}
      <div ref={panelRef} className="min-h-0 flex-1" />
    </div>
  );
}
```

- [ ] **Step 5.4 — Run tests to confirm they pass**

```
cd apps/desktop
pnpm vitest run src/components/organisms/PreviewTabBody.test.tsx
```

Expected: all tests passing.

- [ ] **Step 5.5 — Commit**

```
git add apps/desktop/src/components/organisms/PreviewTabBody.tsx apps/desktop/src/components/organisms/PreviewTabBody.test.tsx
git commit -m "feat(preview): add PreviewTabBody organism"
```

---

## Task 6: WorkspacePanel Integration

**Files:**
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx`

- [ ] **Step 6.1 — Add imports to `WorkspacePanel.tsx`**

At the top of `apps/desktop/src/components/WorkspacePanel.tsx`, add:

```ts
import { PreviewTabBody } from "@/components/organisms/PreviewTabBody";
```

`useWorkspaces` should already be importable from the store (check if it's already imported; if not, add `import { useWorkspaces } from "@/store/workspaces";`).

- [ ] **Step 6.2 — Add `"preview"` to the Tab type**

In `apps/desktop/src/components/WorkspacePanel.tsx`, find:

```ts
type Tab = "tools" | "files" | "skills";
const TABS: Tab[] = ["tools", "files", "skills"];
```

Replace with:

```ts
type Tab = "tools" | "files" | "skills" | "preview";
const TABS: Tab[] = ["tools", "files", "skills"];
```

(Keep `TABS` without `"preview"` — the preview tab button is rendered separately with its badge.)

- [ ] **Step 6.3 — Read preview state from the store**

Inside the `WorkspacePanel` function body, add these selectors (after the existing `useSkills` calls):

```ts
const previewUrl = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.preview?.url ?? null);
const previewDetectedUrl = useWorkspaces((s) => s.previewDetections[workspaceId] ?? null);
const openPreview = useWorkspaces((s) => s.openPreview);
const closePreview = useWorkspaces((s) => s.closePreview);
```

- [ ] **Step 6.4 — Add auto-switch effect**

Inside the `WorkspacePanel` function body, add a `useEffect` that switches to the preview tab whenever `previewUrl` becomes non-null (e.g., after the user clicks "Open preview" in the toast):

```ts
useEffect(() => {
  if (previewUrl) setActiveTab("preview");
}, [previewUrl]);
```

- [ ] **Step 6.5 — Add the preview tab button with badge**

In `WorkspacePanel.tsx`, find the tab bar render section. Currently it maps over `TABS`. After the `{TABS.map(...)}` block (and before the JetBrains button on the right), add the preview tab button:

```tsx
<button
  type="button"
  onClick={() => setActiveTab("preview")}
  className={cn(
    "relative px-3 py-2.5 font-mono text-[9px] font-medium tracking-[0.15em] uppercase transition-colors",
    activeTab !== "preview" && "text-muted-foreground/40 hover:text-muted-foreground/70",
  )}
  style={activeTab === "preview" ? { color: "var(--amber)" } : undefined}
>
  preview
  {previewDetectedUrl !== null && previewDetectedUrl !== (previewUrl ?? "") && (
    <span
      className="absolute right-1 top-2 size-1.5 rounded-full bg-green-400"
      style={{ boxShadow: "0 0 4px #4ade80" }}
    />
  )}
</button>
```

- [ ] **Step 6.6 — Add the preview tab body**

In `WorkspacePanel.tsx`, after the skills tab's `</div>` closing tag (the last of the three existing tab content divs), add:

```tsx
{activeTab === "preview" && (
  <PreviewTabBody
    workspaceId={workspaceId}
    url={previewUrl}
    detectedUrl={previewDetectedUrl}
    onOpenUrl={(url) => { void openPreview(workspaceId, url); }}
    onClose={() => { void closePreview(workspaceId); }}
  />
)}
```

- [ ] **Step 6.7 — Run typecheck and all tests**

```
cd apps/desktop
pnpm typecheck && pnpm vitest run
```

Expected: no type errors, all tests passing.

- [ ] **Step 6.8 — Commit**

```
git add apps/desktop/src/components/WorkspacePanel.tsx
git commit -m "feat(preview): integrate web preview tab into WorkspacePanel"
```

---

## Task 7: Full Test Run + Typecheck

- [ ] **Step 7.1 — Run the full test suite**

```
pnpm -r typecheck && pnpm -r test
```

Expected: all tests pass, no type errors.

- [ ] **Step 7.2 — Start the app and verify end-to-end**

```
cd apps/desktop
pnpm tauri:dev
```

Manual verification checklist:
1. Open a workbench workspace.
2. Launch a session and run `pnpm dev` (or any Vite/Next.js project).
3. Confirm a sonner toast appears: "Dev server detected — localhost:5173" with "Open preview" button.
4. Confirm a green dot badge appears on the "preview" tab in the WorkspacePanel.
5. Click "Open preview" — verify the WorkspacePanel switches to the preview tab and the native webview loads the URL.
6. Enter a different URL manually in the URL bar and press Enter — verify it navigates.
7. Click the close (✕) button — verify the webview closes and preview.url is cleared.
8. Reopen the workspace — verify the previously-active preview URL is restored and the webview reopens.
9. Switch to the "tools" tab — verify the native webview disappears. Switch back — verify it reappears.

- [ ] **Step 7.3 — Final commit (if any fixups needed)**

```
git add -p   # stage only intentional changes
git commit -m "fix(preview): post-review fixups"
```
