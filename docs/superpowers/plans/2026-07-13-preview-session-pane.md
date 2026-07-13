# Web Preview Session Pane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move web preview out of a `WorkspacePanel` tab into a real pane in the workspace's pane tree, triggered by an always-visible header button, matching how tool runs (`"script"` kind) already work.

**Architecture:** Add a `"preview"` session kind carrying `previewUrl`. A new `openPreviewPane` store action creates-or-reuses a single preview pane per workspace via the existing `appendRootSplit`/dedupe pattern. `SessionPane` renders a `PreviewPaneBody` (renamed from `PreviewTabBody`) instead of `Terminal` for this kind, reusing the existing native WebView2 child-window plumbing (`usePreviewIpc`) — extended with a `visible` flag so the webview is hidden/shown (not destroyed/recreated) as the owning workspace becomes active/inactive or another pane goes fullscreen, since all workspaces' pane trees stay mounted simultaneously (unlike the old tab, which only ever existed for the active workspace).

**Tech Stack:** React 19 + TypeScript, Zustand, Tauri 2 (Rust) child `Webview`, Vitest + Testing Library.

## Global Constraints

- One preview pane per workspace — dedupe/focus an existing one, never create a second (spec: "Dedupe: one preview pane, swap content").
- Preview panes are ephemeral — pruned before persistence, never restored on restart (spec: "Persistence").
- The header button lives in `App.tsx`'s workspace header, always visible whenever `isWorkbenchSpace` is true, not gated on `canLaunchHere`.
- Pane placement is always `appendRootSplit(root, "horizontal", session, 0.35)` — a right-hand column, targeting the workspace root regardless of focus.
- No `capabilities/default.json` changes — this project's app-defined `#[tauri::command]` functions (unlike plugin commands) are not gated by capability entries; the existing `preview_open`/`preview_resize`/`preview_close` already work without one, confirmed by inspecting that file.

---

## Task 1: `"preview"` session kind + `openPreviewPane` store action

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts`
- Modify: `apps/desktop/src/lib/sessionStatus.ts`
- Modify: `apps/desktop/src/store/workspaces.ts`
- Test: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Consumes: existing `appendRootSplit(root, direction, newSession, newSize)`, `pruneKind(root, kind)`, `replaceSession(node, sessionId, fn)`, `collectLeaves(node)`, `sessionCountOf(root)` (all in `paneTree.ts`, already imported in `workspaces.ts`).
- Produces: `Session.previewUrl?: string`; `Session["kind"]` includes `"preview"`; store action `openPreviewPane(workspaceId: string, url?: string): void` — later tasks (`SessionPane`, `App.tsx`) call this by name.

- [ ] **Step 1: Add `"preview"` to the kind unions and the `previewUrl` field**

In `apps/desktop/src/lib/workspaceTypes.ts`, change:

```ts
export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "watch" | "script";
```

to:

```ts
export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "watch" | "script" | "preview";
```

and add a field alongside the other kind-specific optional fields (near `scriptCwd?: string;`):

```ts
  // The URL currently loaded in this pane's webview; only set when kind === "preview".
  previewUrl?: string;
```

In `apps/desktop/src/lib/sessionStatus.ts`, change:

```ts
export type SessionKind = "agent" | "terminal" | "watch" | "script";
```

to:

```ts
export type SessionKind = "agent" | "terminal" | "watch" | "script" | "preview";
```

No other change in `sessionStatus.ts` — `reduceStatus`'s `switch (event)` default branch (`return current`) already handles a kind that never receives events safely.

- [ ] **Step 2: Write the failing tests for `openPreviewPane`**

In `apps/desktop/src/store/workspaces.test.ts`, find the existing `describe("openPreview", ...)` and `describe("closePreview", ...)` blocks (search for `describe("openPreview"`) and delete both blocks entirely (they test store fields this task removes in Step 4). In their place, add:

```ts
describe("openPreviewPane", () => {
  it("creates an idle preview-kind leaf with the given url", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
    const leaf = leavesOf(id)[0];
    expect(leaf.session.kind).toBe("preview");
    expect(leaf.session.previewUrl).toBe("http://localhost:5173");
    expect(leaf.session.status).toBe("idle");
  });

  it("creates a blank preview pane when no url is given", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().openPreviewPane(id);
    const leaf = leavesOf(id)[0];
    expect(leaf.session.kind).toBe("preview");
    expect(leaf.session.previewUrl).toBeUndefined();
  });

  it("splits the whole root, not the focused leaf, and focuses the new pane", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id); // seed an existing agent pane, focused
    useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
    expect(layoutOf(id).root?.type).toBe("split");
    const leaves = leavesOf(id);
    expect(leaves).toHaveLength(2);
    expect(leaves.some((l) => l.session.kind === "agent")).toBe(true);
    const previewLeaf = leaves.find((l) => l.session.kind === "preview")!;
    expect(layoutOf(id).activeSessionId).toBe(previewLeaf.session.sessionId);
  });

  it("reuses the existing preview pane and updates its url instead of duplicating", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
    useWorkspaces.getState().addSession(id); // steal focus onto a different pane
    const previewSessionId = leavesOf(id).find((l) => l.session.kind === "preview")!.session.sessionId;

    useWorkspaces.getState().openPreviewPane(id, "http://localhost:3000");

    expect(leavesOf(id)).toHaveLength(2); // no new pane created
    const previewLeaf = leavesOf(id).find((l) => l.session.kind === "preview")!;
    expect(previewLeaf.session.sessionId).toBe(previewSessionId);
    expect(previewLeaf.session.previewUrl).toBe("http://localhost:3000");
    expect(layoutOf(id).activeSessionId).toBe(previewSessionId);
  });

  it("focuses the existing preview pane without changing its url when called with no url", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
    useWorkspaces.getState().addSession(id); // steal focus onto a different pane

    useWorkspaces.getState().openPreviewPane(id);

    const previewLeaf = leavesOf(id).find((l) => l.session.kind === "preview")!;
    expect(previewLeaf.session.previewUrl).toBe("http://localhost:5173");
    expect(layoutOf(id).activeSessionId).toBe(previewLeaf.session.sessionId);
  });

  it("is a no-op for a workspace absent from layouts", () => {
    seedActiveWorkspace();
    const layoutsBefore = useWorkspaces.getState().layouts;
    const workspacesBefore = useWorkspaces.getState().workspaces;

    expect(() =>
      useWorkspaces.getState().openPreviewPane("nonexistent-workspace-id", "http://localhost:5173"),
    ).not.toThrow();

    expect(useWorkspaces.getState().layouts).toBe(layoutsBefore);
    expect(useWorkspaces.getState().workspaces).toBe(workspacesBefore);
  });

  it("schedules persistence when focusing an existing preview pane", () => {
    vi.useFakeTimers();
    const id = seedActiveWorkspace();
    useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
    useWorkspaces.getState().addSession(id); // steal focus onto a different pane
    mockSet.mockClear();

    useWorkspaces.getState().openPreviewPane(id, "http://localhost:3000");
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);

    vi.advanceTimersByTime(900);
    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    vi.useRealTimers();
  });
});
```

Also update the existing `setDetectedPreviewUrl` no-op test that references the now-removed `workspace.preview` field (search for `"is a no-op when the workspace already has that URL open as its active preview"`). Replace it with:

```ts
it("is a no-op when the workspace already has that URL open as its active preview pane", () => {
  const id = seedActiveWorkspace();
  useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
  useWorkspaces.getState().setDetectedPreviewUrl(id, "http://localhost:5173");
  expect(mockToast).not.toHaveBeenCalled();
});
```

Finally, add a pruning test near the existing `"persistSessions drops script leaves from the saved blueprint"` test (search for it in the same file):

```ts
it("persistSessions drops preview leaves from the saved blueprint", () => {
  const ws = makeWs({ id: "ws-1" });
  useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
  useWorkspaces.getState().open("ws-1");
  mockSet.mockClear();

  useWorkspaces.getState().openPreviewPane("ws-1", "http://localhost:5173");

  expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
  const saved = setLastCallFor("saved-sessions");
  expect(saved["ws-1"].root).toBeNull();
});
```

- [ ] **Step 2b: Run the new tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts -t "openPreviewPane"`
Expected: FAIL — `openPreviewPane` is not a function.

- [ ] **Step 3: Add `previewUrl`-aware idle status to `makeSession`**

In `apps/desktop/src/store/workspaces.ts`, change:

```ts
function makeSession(
  kind: Session["kind"] = "agent",
  launchOptions?: LaunchOptions,
  initialPrompt?: string,
): Session {
  return {
    sessionId: crypto.randomUUID(),
    kind,
    status: "working",
    launchOptions,
    initialPrompt,
    claudeSessionId: kind === "agent" ? crypto.randomUUID() : undefined,
  };
}
```

to:

```ts
function makeSession(
  kind: Session["kind"] = "agent",
  launchOptions?: LaunchOptions,
  initialPrompt?: string,
): Session {
  return {
    sessionId: crypto.randomUUID(),
    kind,
    status: kind === "preview" ? "idle" : "working",
    launchOptions,
    initialPrompt,
    claudeSessionId: kind === "agent" ? crypto.randomUUID() : undefined,
  };
}
```

- [ ] **Step 4: Replace `openPreview`/`closePreview` with `openPreviewPane`; remove `Workspace.preview`**

In `apps/desktop/src/store/workspaces.ts`, remove the `preview?: { url: string };` field from the `Workspace` type (it sits right after `board?: BoardDescriptor;`).

In the `State` type block, replace:

```ts
  setDetectedPreviewUrl: (workspaceId: string, url: string) => void;
  openPreview: (workspaceId: string, url: string) => Promise<void>;
  closePreview: (workspaceId: string) => Promise<void>;
```

with:

```ts
  setDetectedPreviewUrl: (workspaceId: string, url: string) => void;
  openPreviewPane: (workspaceId: string, url?: string) => void;
```

Replace the `setDetectedPreviewUrl`/`openPreview`/`closePreview` implementations (the block starting at `setDetectedPreviewUrl: (workspaceId, url) => {` through the end of `closePreview`'s closing brace) with:

```ts
  setDetectedPreviewUrl: (workspaceId, url) => {
    if (get().previewDetections[workspaceId] === url) return;
    const layout = get().layouts[workspaceId];
    const activeUrl = layout
      ? collectLeaves(layout.root).find((l) => l.session.kind === "preview")?.session.previewUrl
      : undefined;
    if (activeUrl === url) return;
    set({ previewDetections: { ...get().previewDetections, [workspaceId]: url } });
    const id = toast(`Dev server detected — ${url.replace(/^https?:\/\//, "")}`, {
      action: {
        label: "Open preview",
        onClick: () => {
          useWorkspaces.getState().openPreviewPane(workspaceId, url);
          toast.dismiss(id);
        },
      },
    });
  },

  openPreviewPane: (workspaceId, url) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    let focusedExisting = false;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const existing = collectLeaves(layout.root).find((l) => l.session.kind === "preview");
      if (existing) {
        focusedExisting = true;
        const root = url
          ? replaceSession(layout.root!, existing.session.sessionId, (sess) => ({ ...sess, previewUrl: url }))
          : layout.root!;
        return {
          layouts: { ...s.layouts, [workspaceId]: { root, activeSessionId: existing.session.sessionId } },
        };
      }
      const session: Session = { ...makeSession("preview"), previewUrl: url };
      const root = appendRootSplit(layout.root, "horizontal", session, 0.35);
      nextWorkspaces = s.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
      );
      nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
      return { workspaces: nextWorkspaces, layouts: nextLayouts };
    });
    if (nextWorkspaces) void persistCache(nextWorkspaces);
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
    else if (focusedExisting) schedulePersist();
  },

  previewDetections: {},
```

(The `previewDetections: {}` field-initializer line was previously placed just before `setDetectedPreviewUrl` in the store's returned object — keep exactly one copy of it; don't duplicate. If it's already present elsewhere in the object literal, don't re-add it here.)

- [ ] **Step 5: Prune `"preview"` leaves before persistence**

In `apps/desktop/src/store/workspaces.ts`, inside `persistSessions`, change:

```ts
    const root = pruneKind(pruneKind(layout.root, "watch"), "script");
```

to:

```ts
    const root = pruneKind(pruneKind(pruneKind(layout.root, "watch"), "script"), "preview");
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts`
Expected: PASS (all tests, including the new `openPreviewPane` and pruning tests).

- [ ] **Step 7: Typecheck**

Run: `pnpm -r typecheck`
Expected: PASS — no remaining references to `openPreview`/`closePreview`/`Workspace.preview` outside this file yet (later tasks fix `WorkspacePanel.tsx`'s usage; if typecheck fails there, that's expected until Task 6 — note it and continue, or reorder to do Task 6's `WorkspacePanel.tsx` removal in the same commit if the typecheck gate blocks you before then). In practice, do Task 6 (`WorkspacePanel.tsx`) as part of finishing this typecheck if it fails at this point, then return here.

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/lib/sessionStatus.ts apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(app): add preview session kind and openPreviewPane store action"
```

---

## Task 2: Rust `preview_set_visible` command

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/preview.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: existing `PreviewState`, `PreviewEntry { gen, webview }`, `lock(&state)` helper — all already defined in `preview.rs`.
- Produces: `#[tauri::command] preview_set_visible(state, id, visible, gen) -> Result<(), String>`, registered in `generate_handler!` — Task 4's `usePreviewIpc` calls this by name via `invoke("preview_set_visible", ...)`.

- [ ] **Step 1: Add the command**

In `apps/desktop/src-tauri/src/commands/preview.rs`, add this function after `preview_resize` (before `preview_close`):

```rust
// async required: see preview_open — webview.hide()/show() dispatch to the main
// thread and would deadlock if this command already ran there synchronously.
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

- [ ] **Step 2: Register the command**

In `apps/desktop/src-tauri/src/lib.rs`, find the `generate_handler!` list containing:

```rust
            commands::preview::preview_open,
            commands::preview::preview_resize,
            commands::preview::preview_close,
```

and change it to:

```rust
            commands::preview::preview_open,
            commands::preview::preview_resize,
            commands::preview::preview_set_visible,
            commands::preview::preview_close,
```

- [ ] **Step 3: Verify the Rust side compiles**

Run: `cd apps/desktop/src-tauri && cargo check`
Expected: PASS, no errors.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/preview.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(app): add preview_set_visible Tauri command"
```

---

## Task 3: `usePreviewIpc` — add `visible` show/hide handling

**Files:**
- Modify: `apps/desktop/src/lib/usePreviewIpc.ts`
- Test: `apps/desktop/src/lib/usePreviewIpc.test.ts` (new — split out of `PreviewTabBody.test.tsx`'s IPC-behavior cases so this hook has direct coverage; the existing `PreviewTabBody.test.tsx` cases that exercise IPC through the component stay as regression coverage and get renamed/adjusted in Task 4)

**Interfaces:**
- Consumes: `invoke` from `@tauri-apps/api/core` (mocked in tests).
- Produces: `usePreviewIpc(workspaceId: string, url: string | null, visible: boolean, panelRef: RefObject<HTMLDivElement | null>, onError: (msg: string | null) => void): void` — Task 4's `PreviewPaneBody` calls this with the new `visible` argument in the 3rd position.

- [ ] **Step 1: Write the failing tests**

Create `apps/desktop/src/lib/usePreviewIpc.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useRef } from "react";
import { usePreviewIpc } from "./usePreviewIpc";

const { mockInvoke } = vi.hoisted(() => ({
  mockInvoke: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const NON_ZERO_RECT: DOMRect = {
  left: 100, top: 200, width: 300, height: 400, right: 400, bottom: 600, x: 100, y: 200,
  toJSON: () => ({}),
};

function renderPreviewIpc(url: string | null, visible: boolean) {
  return renderHook(
    ({ url, visible }: { url: string | null; visible: boolean }) => {
      const ref = useRef<HTMLDivElement>(document.createElement("div"));
      usePreviewIpc("ws-1", url, visible, ref, vi.fn());
    },
    { initialProps: { url, visible } },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("usePreviewIpc visibility", () => {
  it("calls preview_set_visible(false) when visible flips to false after opening", async () => {
    const { rerender } = renderPreviewIpc("http://localhost:5173", true);
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    rerender({ url: "http://localhost:5173", visible: false });
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ id: "ws-1", visible: false }),
      ),
    );
  });

  it("calls preview_set_visible(true) and re-sends bounds when visible flips back to true", async () => {
    const { rerender } = renderPreviewIpc("http://localhost:5173", true);
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    rerender({ url: "http://localhost:5173", visible: false });
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ visible: false }),
      ),
    );
    mockInvoke.mockClear();
    rerender({ url: "http://localhost:5173", visible: true });
    await vi.waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ visible: true }),
      );
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });
  });

  it("does not call preview_set_visible before the webview has finished opening", () => {
    mockInvoke.mockReturnValueOnce(new Promise(() => {})); // preview_open never resolves
    const { rerender } = renderPreviewIpc("http://localhost:5173", true);
    rerender({ url: "http://localhost:5173", visible: false });
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_set_visible", expect.anything());
  });

  it("hides immediately after open resolves if visible flipped false while opening was in-flight", async () => {
    let resolveOpen: () => void = () => {};
    mockInvoke.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveOpen = resolve; }),
    );
    const { rerender } = renderPreviewIpc("http://localhost:5173", true);
    rerender({ url: "http://localhost:5173", visible: false });
    resolveOpen();
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ visible: false }),
      ),
    );
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- usePreviewIpc.test.ts`
Expected: FAIL — `usePreviewIpc` currently takes 4 args (no `visible`), so the 3rd positional arg (`visible`) is silently swallowed into the wrong parameter today; the new assertions on `preview_set_visible` fail because that call never happens.

- [ ] **Step 3: Implement `visible` handling**

Replace the full contents of `apps/desktop/src/lib/usePreviewIpc.ts` with:

```ts
import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";

let nextPreviewGen = 0;

export function usePreviewIpc(
  workspaceId: string,
  url: string | null,
  visible: boolean,
  panelRef: React.RefObject<HTMLDivElement | null>,
  onError: (msg: string | null) => void,
): void {
  const genRef = useRef(0);
  const openedRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    const el = panelRef.current;
    if (!el || !url) return;
    onError(null);
    const gen = ++nextPreviewGen;
    genRef.current = gen;
    openedRef.current = false;

    let attempted = false;
    let cancelled = false;
    let resizing = false;
    let pendingResize = false;

    const sendBounds = async () => {
      if (!visibleRef.current) return;
      const rect = el.getBoundingClientRect();
      // a 0×0 rect means layout hasn't settled yet.
      if (rect.width === 0 || rect.height === 0) return;
      const bounds = {
        id: workspaceId,
        x: rect.left,
        y: rect.top,
        w: rect.width,
        h: rect.height,
      };
      try {
        if (!openedRef.current) {
          if (attempted) return;
          attempted = true;
          await invoke("preview_open", { ...bounds, url, gen });
          openedRef.current = true;
          if (cancelled) {
            invoke("preview_close", { id: workspaceId, gen }).catch(() => {});
            return;
          }
          // visible may have flipped false while preview_open was in-flight.
          if (!visibleRef.current) {
            invoke("preview_set_visible", { id: workspaceId, visible: false, gen }).catch(() => {});
            return;
          }
          void sendBounds();
        } else {
          if (resizing) {
            pendingResize = true;
            return;
          }
          resizing = true;
          await invoke("preview_resize", { ...bounds, gen });
          resizing = false;
          if (cancelled) return;
          if (pendingResize) {
            pendingResize = false;
            void sendBounds();
          }
        }
      } catch (e) {
        resizing = false;
        if (cancelled) return;
        if (pendingResize) {
          pendingResize = false;
          void sendBounds();
        }
        onError(String(e));
      }
    };

    const ro = new ResizeObserver(sendBounds);
    ro.observe(el);
    sendBounds();

    const onWindowEvent = () => { void sendBounds(); };
    window.addEventListener("resize", onWindowEvent);
    window.addEventListener("scroll", onWindowEvent, true);

    return () => {
      cancelled = true;
      ro.disconnect();
      window.removeEventListener("resize", onWindowEvent);
      window.removeEventListener("scroll", onWindowEvent, true);
      invoke("preview_close", { id: workspaceId, gen }).catch(() => {});
    };
  }, [workspaceId, url]);

  useEffect(() => {
    if (!openedRef.current) return;
    invoke("preview_set_visible", { id: workspaceId, visible, gen: genRef.current }).catch(() => {});
    if (!visible) return;
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    invoke("preview_resize", {
      id: workspaceId,
      x: rect.left,
      y: rect.top,
      w: rect.width,
      h: rect.height,
      gen: genRef.current,
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, workspaceId]);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- usePreviewIpc.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/usePreviewIpc.ts apps/desktop/src/lib/usePreviewIpc.test.ts
git commit -m "feat(app): hide/show the preview webview instead of destroying it on visibility change"
```

---

## Task 4: Rename `PreviewTabBody` → `PreviewPaneBody`, drop its own close button

**Files:**
- Create: `apps/desktop/src/components/organisms/PreviewPaneBody.tsx` (content moved from `PreviewTabBody.tsx`)
- Create: `apps/desktop/src/components/organisms/PreviewPaneBody.test.tsx` (content moved from `PreviewTabBody.test.tsx`, `onClose` tests removed, `visible` prop added)
- Delete: `apps/desktop/src/components/organisms/PreviewTabBody.tsx`
- Delete: `apps/desktop/src/components/organisms/PreviewTabBody.test.tsx`

**Interfaces:**
- Consumes: `usePreviewIpc(workspaceId, url, visible, panelRef, onError)` (Task 3's new signature).
- Produces: `PreviewPaneBody({ workspaceId, url, detectedUrl, visible, onOpenUrl }: Props)` — Task 5's `SessionPane` imports and renders this by name.

- [ ] **Step 1: Create `PreviewPaneBody.tsx`**

```tsx
import { useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink } from "lucide-react";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { usePreviewIpc } from "@/lib/usePreviewIpc";

type Props = {
  workspaceId: string;
  url: string | null;
  detectedUrl: string | null;
  visible: boolean;
  onOpenUrl: (url: string) => void;
};

export function PreviewPaneBody({ workspaceId, url, detectedUrl, visible, onOpenUrl }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  usePreviewIpc(workspaceId, url, visible, panelRef, setError);

  const handleNavigate = () => {
    if (inputRef.current) onOpenUrl(inputRef.current.value);
  };

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
        <button
          type="button"
          onClick={handleNavigate}
          className="text-muted-foreground/40 transition-colors hover:text-foreground"
          title="Reload"
          aria-label="Reload preview"
        >
          <span className="text-[10px]">⟳</span>
        </button>
        <input
          key={url ?? ""}
          ref={inputRef}
          id={`preview-url-${workspaceId}`}
          aria-label="Preview URL"
          defaultValue={url ?? detectedUrl ?? ""}
          placeholder="http://localhost:3000"
          onKeyDown={(e) => { if (e.key === "Enter") handleNavigate(); }}
          className="min-w-0 flex-1 bg-transparent font-mono text-[9px] text-foreground outline-none placeholder:text-muted-foreground/30"
        />
        {url && (
          <button
            type="button"
            onClick={() => void openUrl(url)}
            className="text-muted-foreground/40 transition-colors hover:text-foreground"
            title="Open in default browser"
            aria-label="Open in default browser"
          >
            <ExternalLink className="size-2.5" />
          </button>
        )}
      </div>

      {detectedUrl !== null && detectedUrl !== url && (
        <div className="flex shrink-0 items-center gap-2 border-b border-green-900/40 bg-green-950/30 px-2 py-1">
          <span
            className="size-1.5 shrink-0 rounded-full bg-green-400"
            style={{ boxShadow: "0 0 4px #4ade80" }}
          />
          <span className="flex-1 truncate font-mono text-[9px] text-green-400">
            Dev server detected — {detectedUrl.replace(/^https?:\/\//, "")}
          </span>
          <button
            type="button"
            onClick={() => onOpenUrl(detectedUrl)}
            className="font-mono text-[9px] text-green-300 underline hover:text-green-100"
            aria-label={`Open ${detectedUrl}`}
          >
            Open
          </button>
          <button
            type="button"
            onClick={() => void openUrl(detectedUrl)}
            className="font-mono text-[9px] text-green-300 underline hover:text-green-100"
            aria-label={`Open ${detectedUrl} in default browser`}
          >
            Open in browser
          </button>
        </div>
      )}

      {error !== null && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {/* WebView2 anchor — native child webview overlays this div */}
      <div ref={panelRef} className="min-h-0 flex-1" />
    </div>
  );
}
```

Delete `apps/desktop/src/components/organisms/PreviewTabBody.tsx`.

- [ ] **Step 2: Create `PreviewPaneBody.test.tsx`**

Copy `PreviewTabBody.test.tsx`'s content into `apps/desktop/src/components/organisms/PreviewPaneBody.test.tsx` with these changes:
- Import `PreviewPaneBody` from `./PreviewPaneBody` instead of `PreviewTabBody` from `./PreviewTabBody`.
- `baseProps` drops `onClose: vi.fn()` and gains `visible: true`.
- Delete the `"calls onClose when the close button is clicked"` test — the component no longer has a close button.
- Replace every `<PreviewTabBody ...>` JSX usage with `<PreviewPaneBody ...>`.

The full file:

```tsx
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PreviewPaneBody } from "./PreviewPaneBody";

const { mockInvoke, mockOpenUrl } = vi.hoisted(() => ({
  mockInvoke: vi.fn().mockResolvedValue(undefined),
  mockOpenUrl: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mockOpenUrl }));

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const NON_ZERO_RECT: DOMRect = {
  left: 100,
  top: 200,
  width: 300,
  height: 400,
  right: 400,
  bottom: 600,
  x: 100,
  y: 200,
  toJSON: () => ({}),
};

const baseProps = {
  workspaceId: "ws-1",
  url: "http://localhost:5173",
  detectedUrl: null,
  visible: true,
  onOpenUrl: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PreviewPaneBody", () => {
  it("renders the active URL in the URL bar input", () => {
    render(<PreviewPaneBody {...baseProps} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    expect(input).toHaveValue("http://localhost:5173");
  });

  it("does not show detection banner when detectedUrl is null", () => {
    render(<PreviewPaneBody {...baseProps} detectedUrl={null} />);
    expect(screen.queryByText(/dev server detected/i)).not.toBeInTheDocument();
  });

  it("does not show detection banner when detectedUrl equals url", () => {
    render(<PreviewPaneBody {...baseProps} detectedUrl="http://localhost:5173" />);
    expect(screen.queryByText(/dev server detected/i)).not.toBeInTheDocument();
  });

  it("shows detection banner when detectedUrl differs from url", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl="http://localhost:5173" />);
    expect(screen.getByText(/dev server detected/i)).toBeInTheDocument();
    expect(screen.getByText(/localhost:5173/)).toBeInTheDocument();
  });

  it("calls onOpenUrl with detectedUrl when banner Open button is clicked", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl="http://localhost:5173" onOpenUrl={onOpenUrl} />);
    fireEvent.click(screen.getByRole("button", { name: "Open http://localhost:5173" }));
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:5173");
  });

  it("opens the detected URL in the default browser when the banner's browser button is clicked", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl="http://localhost:5173" />);
    fireEvent.click(screen.getByRole("button", { name: "Open http://localhost:5173 in default browser" }));
    expect(mockOpenUrl).toHaveBeenCalledWith("http://localhost:5173");
  });

  it("shows an external-open button for the active url and opens it in the default browser", () => {
    render(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);
    fireEvent.click(screen.getByRole("button", { name: /open in default browser/i }));
    expect(mockOpenUrl).toHaveBeenCalledWith("http://localhost:5173");
  });

  it("does not show the external-open button when there is no active url", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl={null} />);
    expect(screen.queryByRole("button", { name: /open in default browser/i })).not.toBeInTheDocument();
  });

  it("calls onOpenUrl when Enter is pressed in the URL input", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewPaneBody {...baseProps} onOpenUrl={onOpenUrl} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    fireEvent.change(input, { target: { value: "http://localhost:3000" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:3000");
  });

  it("calls invoke preview_open when a url is provided", () => {
    render(<PreviewPaneBody {...baseProps} />);
    expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.objectContaining({
      id: "ws-1",
      url: "http://localhost:5173",
    }));
  });

  it("calls invoke preview_close on unmount", () => {
    const { unmount } = render(<PreviewPaneBody {...baseProps} />);
    unmount();
    expect(mockInvoke).toHaveBeenCalledWith("preview_close", expect.objectContaining({ id: "ws-1" }));
  });

  it("passes the same gen to preview_close as was sent to preview_open on unmount", async () => {
    const { unmount } = render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    const openCall = mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_open");
    const openGen = openCall![1].gen;
    unmount();
    const closeCall = mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_close");
    expect(closeCall![1].gen).toBe(openGen);
  });

  it("uses a higher gen for preview_open after the url prop changes", async () => {
    const { rerender } = render(
      <PreviewPaneBody {...baseProps} url="http://localhost:5173" />,
    );
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ url: "http://localhost:5173" }),
      ),
    );
    const gen1 = mockInvoke.mock.calls.find(
      ([cmd, a]) => cmd === "preview_open" && a?.url === "http://localhost:5173",
    )![1].gen as number;

    rerender(<PreviewPaneBody {...baseProps} url="http://localhost:3000" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ url: "http://localhost:3000" }),
      ),
    );
    const gen2 = mockInvoke.mock.calls.find(
      ([cmd, a]) => cmd === "preview_open" && a?.url === "http://localhost:3000",
    )![1].gen as number;

    expect(gen2).toBeGreaterThan(gen1);
  });

  it("pre-fills input with detectedUrl when url is null", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl="http://localhost:5173" />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    expect(input).toHaveValue("http://localhost:5173");
  });

  it("pre-fills input with empty string when both url and detectedUrl are null", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl={null} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    expect(input).toHaveValue("");
  });

  it("calls onOpenUrl with current input value when reload button is clicked", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewPaneBody {...baseProps} onOpenUrl={onOpenUrl} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    fireEvent.change(input, { target: { value: "http://localhost:8000" } });
    fireEvent.click(screen.getByRole("button", { name: /reload preview/i }));
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:8000");
  });

  it("does not call invoke preview_open when the panel element has zero dimensions", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      ...NON_ZERO_RECT,
      width: 0,
      height: 0,
    });
    render(<PreviewPaneBody {...baseProps} />);
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_open", expect.anything());
  });

  it("shows an error banner when preview_open rejects", async () => {
    mockInvoke.mockRejectedValueOnce("WebView2 init failed");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("WebView2 init failed");
  });

  it("dismisses the error banner when the dismiss button is clicked", async () => {
    mockInvoke.mockRejectedValueOnce("some error");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /dismiss error/i }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("calls preview_open exactly once while the first open is still in-flight", () => {
    mockInvoke.mockReturnValueOnce(new Promise(() => {}));
    render(<PreviewPaneBody {...baseProps} />);
    window.dispatchEvent(new Event("resize"));
    const openCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_open");
    expect(openCalls).toHaveLength(1);
  });

  it("does not retry preview_open on subsequent events after the first open rejects", async () => {
    mockInvoke.mockRejectedValueOnce("WebView2 init failed");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    window.dispatchEvent(new Event("resize"));
    const openCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_open");
    expect(openCalls).toHaveLength(1);
  });

  it("shows an error banner when preview_resize rejects after a successful open", async () => {
    mockInvoke
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce("resize failed");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    window.dispatchEvent(new Event("resize"));
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("resize failed");
    });
  });

  it("calls preview_resize exactly once while a resize is still in-flight", async () => {
    mockInvoke
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(new Promise(() => {}));
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    window.dispatchEvent(new Event("resize"));
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });
    window.dispatchEvent(new Event("resize"));
    const resizeCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize");
    expect(resizeCalls).toHaveLength(1);
  });

  it("fires a second preview_resize after the first settles while a second resize was pending", async () => {
    let resolveFirstResize: () => void = () => {};
    mockInvoke
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(new Promise<void>((resolve) => { resolveFirstResize = resolve; }));
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );

    window.dispatchEvent(new Event("resize"));
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });

    window.dispatchEvent(new Event("resize"));
    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize"),
    ).toHaveLength(1);

    resolveFirstResize();
    await waitFor(() => {
      expect(
        mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize"),
      ).toHaveLength(2);
    });
  });

  it("fires another preview_resize after the first one rejects while a second resize was pending", async () => {
    let rejectFirstResize: (reason: string) => void = () => {};
    mockInvoke
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(new Promise<void>((_, reject) => { rejectFirstResize = reject; }))
      .mockResolvedValueOnce(undefined);
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );

    window.dispatchEvent(new Event("resize"));
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });

    window.dispatchEvent(new Event("resize"));
    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize"),
    ).toHaveLength(1);

    rejectFirstResize("resize failed");
    await waitFor(() => {
      expect(
        mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize"),
      ).toHaveLength(2);
    });
  });

  it("input shows the new url when the url prop changes", () => {
    const { rerender } = render(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);
    expect(screen.getByRole("textbox", { name: /preview url/i })).toHaveValue("http://localhost:5173");

    rerender(<PreviewPaneBody {...baseProps} url="http://localhost:3000" />);
    expect(screen.getByRole("textbox", { name: /preview url/i })).toHaveValue("http://localhost:3000");
  });
});
```

Delete `apps/desktop/src/components/organisms/PreviewTabBody.test.tsx`.

- [ ] **Step 3: Run the tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- PreviewPaneBody.test.tsx`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src/components/organisms/PreviewPaneBody.tsx apps/desktop/src/components/organisms/PreviewPaneBody.test.tsx
git rm apps/desktop/src/components/organisms/PreviewTabBody.tsx apps/desktop/src/components/organisms/PreviewTabBody.test.tsx
git commit -m "refactor(app): rename PreviewTabBody to PreviewPaneBody, drop its own close button"
```

---

## Task 5: `SessionPane` renders `PreviewPaneBody` for `kind === "preview"`

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx`
- Test: `apps/desktop/src/components/SessionPane.test.tsx`

**Interfaces:**
- Consumes: `PreviewPaneBody` (Task 4), `useWorkspaces((s) => s.openPreviewPane)` and `useWorkspaces((s) => s.previewDetections)` (Task 1) — self-selected, same pattern `SessionPane` already uses for `useMachine`/`useBackend` on the `watch` kind. No new `Props` fields needed.
- Produces: nothing new consumed elsewhere — `SessionPane`'s existing `Props` (unchanged) already includes `workspaceId` and `visible`.

- [ ] **Step 1: Write the failing tests**

In `apps/desktop/src/components/SessionPane.test.tsx`, add near the existing `describe("SessionPane script kind", ...)` block:

```tsx
vi.mock("@/components/organisms/PreviewPaneBody", () => ({
  PreviewPaneBody: vi.fn(() => <div data-testid="preview-pane-body" />),
}));
```

(add this alongside the file's other top-level `vi.mock` calls, e.g. right after `vi.mock("@/components/Terminal", ...)`), and add the import:

```tsx
import { PreviewPaneBody } from "@/components/organisms/PreviewPaneBody";
```

(alongside the existing `import { Terminal } from "@/components/Terminal";`). Also add a mock for the workspaces store near the other `vi.mock` calls:

```tsx
const mockOpenPreviewPane = vi.hoisted(() => vi.fn());
const mockPreviewDetections = vi.hoisted(() => ({ current: {} as Record<string, string> }));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { openPreviewPane: typeof mockOpenPreviewPane; previewDetections: Record<string, string> }) => unknown) =>
    sel({ openPreviewPane: mockOpenPreviewPane, previewDetections: mockPreviewDetections.current }),
}));
```

Then add the new describe block after `describe("SessionPane script kind", ...)`:

```tsx
describe("SessionPane preview kind", () => {
  it("renders the PREVIEW label when session.kind is 'preview'", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "preview" })} />);
    expect(screen.getByText("PREVIEW")).toBeInTheDocument();
  });

  it("renders PreviewPaneBody instead of Terminal for the preview kind", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "preview" })} />);
    expect(screen.getByTestId("preview-pane-body")).toBeInTheDocument();
    expect(vi.mocked(Terminal)).not.toHaveBeenCalled();
  });

  it("passes session.previewUrl, workspaceId, and visible through to PreviewPaneBody", () => {
    render(
      <SessionPane
        {...baseProps}
        workspaceId="ws-7"
        visible={false}
        session={makeSession({ kind: "preview", previewUrl: "http://localhost:5173" })}
      />,
    );
    const calls = vi.mocked(PreviewPaneBody).mock.calls;
    const call = calls[calls.length - 1]?.[0];
    expect(call).toMatchObject({ workspaceId: "ws-7", url: "http://localhost:5173", visible: false });
  });

  it("calls openPreviewPane when PreviewPaneBody's onOpenUrl fires", () => {
    render(<SessionPane {...baseProps} workspaceId="ws-1" session={makeSession({ kind: "preview" })} />);
    const calls = vi.mocked(PreviewPaneBody).mock.calls;
    const onOpenUrl = calls[calls.length - 1]![0].onOpenUrl as (url: string) => void;
    onOpenUrl("http://localhost:3000");
    expect(mockOpenPreviewPane).toHaveBeenCalledWith("ws-1", "http://localhost:3000");
  });

  it("hides the Reset and Export transcript buttons for the preview kind", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "preview" })} />);
    expect(screen.queryByTitle("Reset session")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Export transcript")).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- SessionPane.test.tsx -t "preview kind"`
Expected: FAIL — no `"preview"` branch exists yet in `SessionPane`, so it falls through to rendering `Terminal`.

- [ ] **Step 3: Implement the `SessionPane` changes**

In `apps/desktop/src/components/SessionPane.tsx`, add imports:

```tsx
import { PreviewPaneBody } from "@/components/organisms/PreviewPaneBody";
import { useWorkspaces } from "@/store/workspaces";
```

Inside the component body, alongside the existing `useMachine`/`useBackend` selectors, add:

```tsx
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
  const previewDetectedUrl = useWorkspaces((s) => s.previewDetections[workspaceId]);
```

Update `defaultLabel`:

```tsx
  const defaultLabel =
    session.kind === "terminal"
      ? "SHELL"
      : session.kind === "watch"
        ? "WATCH"
        : session.kind === "script"
          ? "TOOL"
          : session.kind === "preview"
            ? "PREVIEW"
            : `#${String(index + 1).padStart(2, "0")}`;
```

Wrap the Reset button (the `<button>` with `title="Reset session"`) so it's hidden for the preview kind:

```tsx
        {session.kind !== "preview" && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); void confirmReset({ title: "Reset session?", description: "The running process will be killed and the pane cleared.", confirmLabel: "Reset", destructive: true }).then((ok) => { if (ok) onReset(); }); }}
            className="rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
            tabIndex={-1}
            title="Reset session"
          >
            <RotateCcw className="size-3" />
          </button>
        )}
```

Wrap the Export transcript button (the `<button>` with `title="Export transcript"`) the same way:

```tsx
        {session.kind !== "preview" && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); void handleExport(); }}
            className="rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
            tabIndex={-1}
            title="Export transcript"
          >
            <Download className="size-3" />
          </button>
        )}
```

Replace the Terminal-rendering block:

```tsx
      {/* Terminal */}
      <div className="min-h-0 flex-1 bg-[#050811] p-0.5">
        <Terminal
          ref={termRef}
          sessionId={session.sessionId}
          ptyId={ptyId}
          kind={session.kind}
          watchSessionId={session.watchSessionId}
          workspaceId={workspaceId}
          command={command}
          args={args}
          cwd={cwd}
          env={env}
          agentId={agentId}
          remoteHost={remoteHost}
          statusPath={statusPath}
          fontSize={fontSize}
          visible={visible}
          onExit={onExit}
          onEvent={onEvent}
          onShortcut={onShortcut}
          onTitle={onTitleDetected}
          onCwdChange={onCwdChange}
          onShellReady={onShellReady}
          onControlChange={setControlState}
          onFirstSubmit={onFirstSubmit}
        />
      </div>
```

with:

```tsx
      {session.kind === "preview" ? (
        <PreviewPaneBody
          workspaceId={workspaceId}
          url={session.previewUrl ?? null}
          detectedUrl={previewDetectedUrl ?? null}
          visible={visible}
          onOpenUrl={(url) => openPreviewPane(workspaceId, url)}
        />
      ) : (
        <div className="min-h-0 flex-1 bg-[#050811] p-0.5">
          <Terminal
            ref={termRef}
            sessionId={session.sessionId}
            ptyId={ptyId}
            kind={session.kind}
            watchSessionId={session.watchSessionId}
            workspaceId={workspaceId}
            command={command}
            args={args}
            cwd={cwd}
            env={env}
            agentId={agentId}
            remoteHost={remoteHost}
            statusPath={statusPath}
            fontSize={fontSize}
            visible={visible}
            onExit={onExit}
            onEvent={onEvent}
            onShortcut={onShortcut}
            onTitle={onTitleDetected}
            onCwdChange={onCwdChange}
            onShellReady={onShellReady}
            onControlChange={setControlState}
            onFirstSubmit={onFirstSubmit}
          />
        </div>
      )}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- SessionPane.test.tsx`
Expected: PASS (all tests, including the new preview-kind describe block and the pre-existing ones).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat(app): render PreviewPaneBody for preview-kind session panes"
```

---

## Task 6: `App.tsx` — header button + `cmd` chain branch

**Files:**
- Modify: `apps/desktop/src/App.tsx`
- Test: `apps/desktop/src/App.test.tsx` (if the file has an existing test render harness for the workspace header — extend it; otherwise this task's manual verification in Step 4 stands in, since `App.tsx` today has no per-button unit tests for the other header buttons like `WatchPopover` either)

**Interfaces:**
- Consumes: `useWorkspaces((s) => s.openPreviewPane)` (Task 1).
- Produces: nothing new consumed by later tasks.

- [ ] **Step 1: Check whether `App.test.tsx` covers the workspace header buttons**

Run: `grep -n "WatchPopover\|New terminal session" apps/desktop/src/App.test.tsx`

If this returns matches, mirror whatever pattern renders/asserts on those buttons for the new preview button (same `isWorkbenchSpace` gating). If it returns nothing, the existing header buttons have no dedicated unit test today — skip straight to Step 2 and rely on Step 4's manual check plus the exhaustive coverage already added in Tasks 1 and 5 (store action + pane rendering).

- [ ] **Step 2: Add the import and store selector**

In `apps/desktop/src/App.tsx`, add `Globe` to the existing `lucide-react` import:

```tsx
import { Plus, SquareTerminal, PanelRightClose, PanelRightOpen, CircleHelp, Radio, Globe } from "lucide-react";
```

Add the store selector alongside the existing `useWorkspaces` selectors (near `const runScript = useWorkspaces((s) => s.runScript);`):

```tsx
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
```

- [ ] **Step 3: Add the header button**

In the workspace `<header>` block, find the `{activeId && (<WatchPopover .../>)}` line (the last item inside the `{activeLayout && isWorkbenchSpace && (...)}` group) and add the new button directly after that `<WatchPopover />` block, still inside the `isWorkbenchSpace` fragment but not nested under `canLaunchHere`:

```tsx
                {activeId && (
                  <WatchPopover
                    workspaceId={activeId}
                    onWatch={(sessionId) => addWatchSession(activeId, sessionId)}
                  />
                )}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="Open preview pane"
                  onClick={() => activeId && openPreviewPane(activeId)}
                >
                  <Globe className="size-4" />
                </Button>
              </>
            )}
```

(This replaces the existing `{activeId && (<WatchPopover .../>)}\n              </>\n            )}` closing — the new `<Button>` sits between the `WatchPopover` block and the closing `</>` / `)}` of the `{activeLayout && isWorkbenchSpace && (...)}` fragment, so it renders whenever that fragment does, i.e. regardless of `canLaunchHere`.)

- [ ] **Step 4: Add the `cmd` resolution branch**

In the pane-tree `renderLeaf` callback, find:

```tsx
                            const cmd =
                              session.kind === "terminal"
                                ? buildTerminalCommand(ws.folder, ws.remoteHost)
                                : session.kind === "watch"
                                  ? { command: "", args: [] as string[], cwd: undefined }
                                  : session.kind === "script"
                                    ? { command: session.scriptCommand ?? "", args: session.scriptArgs ?? [], cwd: session.scriptCwd }
                                    : buildCommand(
                                        ws.agentId, ws.folder, ws.remoteHost, remoteStatus,
                                        session.launchOptions, session.initialPrompt,
                                        resolveClaudeSessionArg(session),
                                      );
```

and change it to:

```tsx
                            const cmd =
                              session.kind === "terminal"
                                ? buildTerminalCommand(ws.folder, ws.remoteHost)
                                : session.kind === "watch"
                                  ? { command: "", args: [] as string[], cwd: undefined }
                                  : session.kind === "script"
                                    ? { command: session.scriptCommand ?? "", args: session.scriptArgs ?? [], cwd: session.scriptCwd }
                                    : session.kind === "preview"
                                      ? { command: "", args: [] as string[], cwd: undefined }
                                      : buildCommand(
                                          ws.agentId, ws.folder, ws.remoteHost, remoteStatus,
                                          session.launchOptions, session.initialPrompt,
                                          resolveClaudeSessionArg(session),
                                        );
```

- [ ] **Step 5: Typecheck and run the full desktop test suite**

Run: `pnpm -r typecheck`
Expected: PASS.

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS for every file except `WorkspacePanel.test.tsx`, which still references the now-removed `openPreview`/`closePreview`/preview-tab UI until Task 7 — that failure is expected and fixed next.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/App.tsx
git commit -m "feat(app): add workspace-header button to open the preview pane"
```

---

## Task 7: Remove the `WorkspacePanel` preview tab

**Files:**
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx`
- Modify: `apps/desktop/src/components/WorkspacePanel.test.tsx`

**Interfaces:**
- Consumes: nothing new.
- Produces: nothing consumed elsewhere — this is the last piece removing the old preview surface.

- [ ] **Step 1: Update `WorkspacePanel.test.tsx`'s mocks and remove the preview-tab describe block**

In `apps/desktop/src/components/WorkspacePanel.test.tsx`:

Replace the hoisted mock state block:

```tsx
const {
  mockWorkspaces,
  mockPreviewDetections,
  mockOpenPreview,
  mockClosePreview,
  mockInvoke,
} = vi.hoisted(() => ({
  mockWorkspaces: { current: [] as { id: string; preview?: { url: string } }[] },
  mockPreviewDetections: { current: {} as Record<string, string> },
  mockOpenPreview: vi.fn(),
  mockClosePreview: vi.fn(),
  mockInvoke: vi.fn().mockResolvedValue(null),
}));
```

with:

```tsx
const {
  mockWorkspaces,
  mockInvoke,
} = vi.hoisted(() => ({
  mockWorkspaces: { current: [] as { id: string }[] },
  mockInvoke: vi.fn().mockResolvedValue(null),
}));
```

Replace the `@/store/workspaces` mock:

```tsx
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: unknown) => unknown) =>
    sel({
      workspaces: mockWorkspaces.current,
      previewDetections: mockPreviewDetections.current,
      openPreview: mockOpenPreview,
      closePreview: mockClosePreview,
    }),
}));
```

with:

```tsx
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: unknown) => unknown) =>
    sel({
      workspaces: mockWorkspaces.current,
    }),
}));
```

Remove the `PreviewTabBody` mock block entirely:

```tsx
const { capturedPreviewProps } = vi.hoisted(() => ({
  capturedPreviewProps: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/components/organisms/PreviewTabBody", () => ({
  PreviewTabBody: (props: Record<string, unknown>) => {
    capturedPreviewProps.current = props;
    return <div data-testid="preview-tab-body" />;
  },
}));
```

In `beforeEach`, remove the now-unused lines:

```tsx
  mockPreviewDetections.current = {};
  mockOpenPreview.mockClear();
  mockClosePreview.mockClear();
```

and

```tsx
  capturedPreviewProps.current = null;
```

Delete the entire `describe("preview tab", ...)` block (from `describe("preview tab", () => {` through its matching closing `});`, immediately before `describe("atelier run panel", ...)`).

- [ ] **Step 2: Run the test file to verify it fails only on the component (not the test file itself)**

Run: `pnpm --filter @atelier/desktop test -- WorkspacePanel.test.tsx`
Expected: FAIL — `WorkspacePanel.tsx` still imports the deleted `PreviewTabBody` module and reads `s.preview`/`s.openPreview`/`s.closePreview` (which the mock above no longer provides), so remaining tests error.

- [ ] **Step 3: Remove the preview tab from `WorkspacePanel.tsx`**

In `apps/desktop/src/components/WorkspacePanel.tsx`:

Remove the import:

```tsx
import { PreviewTabBody } from "@/components/organisms/PreviewTabBody";
```

Change:

```tsx
type Tab = "tools" | "files" | "skills" | "preview";
```

to:

```tsx
type Tab = "tools" | "files" | "skills";
```

Remove these four lines (the preview-specific selectors):

```tsx
  const previewUrl = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.preview?.url ?? null);
  const previewDetectedUrl = useWorkspaces((s) => s.previewDetections[workspaceId] ?? null);
  const openPreview = useWorkspaces((s) => s.openPreview);
  const closePreview = useWorkspaces((s) => s.closePreview);
```

Remove the auto-switch effect:

```tsx
  useEffect(() => {
    if (previewUrl) setActiveTab("preview");
  }, [previewUrl]);
```

Remove the standalone preview tab button (the block right after the `{TABS.map(...)}` loop):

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

Remove the preview tab body render block at the end of the component (just before the closing `</aside>`):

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

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- WorkspacePanel.test.tsx`
Expected: PASS.

- [ ] **Step 5: Run the full desktop test suite and typecheck**

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS across the board.

Run: `pnpm -r typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/components/WorkspacePanel.tsx apps/desktop/src/components/WorkspacePanel.test.tsx
git commit -m "refactor(app): remove the WorkspacePanel preview tab"
```

---

## Task 8: Manual end-to-end verification

**Files:** none (verification only).

- [ ] **Step 1: Launch the app**

Run: `pnpm tauri:dev` (from `apps/desktop/`)

- [ ] **Step 2: Verify pane creation and dedupe**

1. Open a workbench workspace. Click the new globe/preview icon in the workspace header.
2. Confirm a new pane appears as a right-hand column (~35% width) with an empty URL bar, `SessionPane` chrome (drag handle, split buttons, fullscreen, close, flag — no Reset/Export buttons).
3. Type `http://localhost:5173` (or any reachable local URL) into the bar and press Enter — confirm the native webview loads inside the pane.
4. Click the header preview button again — confirm it focuses the same pane (no second pane created).
5. Split the preview pane, toggle fullscreen on it, and confirm the webview repositions correctly in both cases (via the existing `ResizeObserver`/`preview_resize` path).

- [ ] **Step 3: Verify cross-workspace hiding**

1. With a preview pane open and loaded in workspace A, switch to workspace B.
2. Confirm the webview from workspace A is not visible over workspace B (this is the `visible`/`preview_set_visible` fix from Task 3).
3. Switch back to workspace A — confirm the webview reappears without a full reload (scroll position, if scrolled, should be preserved — evidence that `hide()`/`show()` was used instead of destroy/recreate).

- [ ] **Step 4: Verify dev-server auto-detection**

1. In a terminal pane in the same workspace, run a local dev server (e.g. `pnpm dev`).
2. Confirm the "Dev server detected" toast appears with an "Open preview" action.
3. Click it — confirm it opens/focuses the preview pane with that URL (not a tab).

- [ ] **Step 5: Verify ephemeral persistence**

1. With a preview pane open, restart the app (or use the app's reload/restart flow).
2. Confirm the workspace reopens without a preview pane (ephemeral, not restored) — matching how script/tool-run panes already behave.

- [ ] **Step 6: Verify the old preview tab is gone**

Confirm the `WorkspacePanel` side panel now shows only `tools` / `files` / `skills` tabs — no `preview` tab remains.

---

## Self-Review Notes

- **Spec coverage:** Data model (Task 1), pane placement (Task 1's `appendRootSplit` call), trigger button (Task 6), dedupe (Task 1's `openPreviewPane`), detection (Task 1's `setDetectedPreviewUrl` update), pane body (Tasks 4–5), visibility (Tasks 2–3), wiring changes (Tasks 5–7), persistence (Task 1 Step 5) — all covered. Testing section of the spec is covered by the test steps in each task.
- **Correction from the spec:** the spec's "Rust side / capability" note assumed `capabilities/default.json` would need new entries for `preview_set_visible`; inspecting that file during planning showed the existing `preview_open`/`preview_resize`/`preview_close` commands have **no** capability entries at all (this project's custom `#[tauri::command]` functions aren't gated that way, unlike plugin commands) — so Task 2 does not touch `capabilities/default.json`, documented in Global Constraints.
- **Type consistency check:** `openPreviewPane(workspaceId: string, url?: string): void` is used identically in Task 1 (definition), Task 5 (`SessionPane`'s `onOpenUrl` callback), and Task 6 (header button `onClick`). `usePreviewIpc`'s new signature `(workspaceId, url, visible, panelRef, onError)` matches its Task 3 definition and Task 4's `PreviewPaneBody` call site. `PreviewPaneBody`'s `Props` (`workspaceId`, `url`, `detectedUrl`, `visible`, `onOpenUrl`) match between Task 4's definition and Task 5's `SessionPane` render call.
