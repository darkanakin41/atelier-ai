# Per-Workspace Notification Mute Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user mute a single workspace's notifications (log entries, unread badge, toast/system/sound — all of it) from the workspace list, toggled via the existing per-workspace context menu.

**Architecture:** A local-only `muted` boolean on `Workspace`, toggled by a new `toggleMute` store action that mirrors the existing `togglePin` action exactly (same persistence path, same non-synced-to-backend behavior). One enforcement gate in `useNotificationWatcher.ts`'s transition loop skips muted workspaces before any push/toast/system/sound side effect runs. A context-menu item toggles it; a row icon surfaces the state.

**Tech Stack:** React 19 + TypeScript, Zustand (`store/workspaces.ts`), Vitest + Testing Library.

## Global Constraints

- `muted` is local-only: not synced to the backend, not included in `toBackendPatch`, persisted the same way as `pinned` (spec §1).
- Full mute means zero Notification Center log entries, zero unread-badge contribution, zero toast/system/sound for that workspace (spec goal).
- No Settings-screen list, no in-panel "muted" indicator inside `NotificationCenter.tsx` (spec §Scope boundary).
- Every native form control needs an `id`/`name` + label — not applicable here (no new form fields), but menu items and icons need accessible titles/labels per project convention.

---

### Task 1: `muted` field + `toggleMute` action on the workspaces store

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts:29-65` (Workspace type), `:156` (action type signature), `:184-203` (`fromBackend`), `:683-689` (add action next to `togglePin`)
- Test: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Produces: `Workspace.muted?: boolean`, `toggleMute(id: string): Promise<void>` on the `useWorkspaces` store — consumed by Task 2 (read-only lookup) and Task 3 (calls the action).

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/store/workspaces.test.ts`, right after the existing `describe("useWorkspaces.togglePin", ...)` block (around line 555, after its closing `});`):

```ts
// --- toggleMute() ---

describe("useWorkspaces.toggleMute", () => {
  it("mutes an unmuted workspace locally without calling backend", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().toggleMute("ws-1");

    expect(useWorkspaces.getState().workspaces[0].muted).toBe(true);
    expect(mockClient.updateWorkspace).not.toHaveBeenCalled();
    expect(mockClient.createWorkspace).not.toHaveBeenCalled();
  });

  it("unmutes a muted workspace", async () => {
    const ws = makeWs({ id: "ws-1", muted: true });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().toggleMute("ws-1");

    expect(useWorkspaces.getState().workspaces[0].muted).toBe(false);
  });

  it("persists the updated workspaces to the local cache", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().toggleMute("ws-1");

    expect(mockSet).toHaveBeenCalledWith("workspaces", [{ ...ws, muted: true }]);
  });

  it("leaves other workspaces untouched", async () => {
    const ws1 = makeWs({ id: "ws-1" });
    const ws2 = makeWs({ id: "ws-2" });
    useWorkspaces.setState({ workspaces: [ws1, ws2] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().toggleMute("ws-1");

    expect(useWorkspaces.getState().workspaces.find((w) => w.id === "ws-2")?.muted).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts -t toggleMute`
Expected: FAIL — `useWorkspaces.getState().toggleMute is not a function`

- [ ] **Step 3: Add the `muted` field to the `Workspace` type**

In `apps/desktop/src/store/workspaces.ts`, in the `Workspace` type (starts at line 29), add after the `pinned` field (line 59):

```ts
  // Local-only, like pinned — fully silences this workspace's notifications
  // (no Notification Center log entry, no unread-badge contribution, no
  // toast/system/sound). Not synced to the backend.
  muted?: boolean;
```

- [ ] **Step 4: Merge `muted` from local storage in `fromBackend`**

In `fromBackend` (around line 200, right after `pinned: local?.pinned,`):

```ts
    pinned: local?.pinned,
    muted: local?.muted,
```

- [ ] **Step 5: Add `toggleMute` to the store's action type**

In the store's action-type block, right after `togglePin: (id: string) => Promise<void>;` (line 156):

```ts
  togglePin: (id: string) => Promise<void>;
  toggleMute: (id: string) => Promise<void>;
```

- [ ] **Step 6: Implement `toggleMute`**

Right after the `togglePin` implementation (lines 683-689):

```ts
  togglePin: async (id) => {
    const next = get().workspaces.map((w) =>
      w.id === id ? { ...w, pinned: !w.pinned } : w,
    );
    set({ workspaces: next });
    await persistCache(next);
  },

  toggleMute: async (id) => {
    const next = get().workspaces.map((w) =>
      w.id === id ? { ...w, muted: !w.muted } : w,
    );
    set({ workspaces: next });
    await persistCache(next);
  },
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts -t toggleMute`
Expected: PASS (4 tests)

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(desktop): add per-workspace muted field and toggleMute action"
```

---

### Task 2: Gate notification dispatch on `muted` in `useNotificationWatcher`

**Files:**
- Modify: `apps/desktop/src/lib/useNotificationWatcher.ts:45-73`
- Test: `apps/desktop/src/lib/useNotificationWatcher.test.tsx`

**Interfaces:**
- Consumes: `Workspace.muted` (Task 1) via `state.workspaces` already present in the subscribe callback's `state` argument.
- Produces: no new exports — behavioral change only, verified by test.

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/lib/useNotificationWatcher.test.tsx`, inside the `describe("useNotificationWatcher", ...)` block, after the `"pushes a notification-center event for every trigger transition"` test (after line 178):

```ts
  it("does nothing for a transition on a muted workspace", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.workspaces = [{ id: "w2", name: "Workspace 2", muted: true }];
    subscribeListener!(state, prev);

    expect(mockPush).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("still notifies an unmuted workspace (regression guard)", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.workspaces = [{ id: "w2", name: "Workspace 2", muted: false }];
    subscribeListener!(state, prev);

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledTimes(1);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- useNotificationWatcher.test.tsx -t muted`
Expected: FAIL — `mockPush`/`toast` called despite `muted: true` (no gate exists yet)

- [ ] **Step 3: Add the mute gate**

In `apps/desktop/src/lib/useNotificationWatcher.ts`, inside the `for (const t of transitions)` loop (starts at line 51), add the gate as the first line of the loop body:

```ts
      for (const t of transitions) {
        const ws = state.workspaces.find((w) => w.id === t.workspaceId);
        if (ws?.muted) continue;

        const { title, body, workspaceName, label, status } = buildMessage(t, state);
```

(This replaces the existing first line inside the loop — the `const { title, body, ... } = buildMessage(t, state);` stays, just gains the two new lines above it.)

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- useNotificationWatcher.test.tsx`
Expected: PASS (all tests in the file, including the two new ones)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/useNotificationWatcher.ts apps/desktop/src/lib/useNotificationWatcher.test.tsx
git commit -m "feat(desktop): skip notification dispatch for muted workspaces"
```

---

### Task 3: "Mute notifications" context-menu item

**Files:**
- Modify: `apps/desktop/src/components/molecules/WorkspaceContextMenu.tsx:1-30, 62-99`
- Test: `apps/desktop/src/components/molecules/WorkspaceContextMenu.test.tsx`

**Interfaces:**
- Consumes: `useWorkspaces((s) => s.toggleMute)` (Task 1), `workspace.muted` (Task 1).
- Produces: no new exports — UI-only addition to an existing component.

- [ ] **Step 1: Write the failing tests**

In `apps/desktop/src/components/molecules/WorkspaceContextMenu.test.tsx`, extend the hoisted mocks (lines 6-16) to include `toggleMute`:

```ts
const { mockUpdateAgent, mockTogglePin, mockToggleMute, mockUpdateConfig } = vi.hoisted(() => ({
  mockUpdateAgent: vi.fn(),
  mockTogglePin: vi.fn(),
  mockToggleMute: vi.fn(),
  mockUpdateConfig: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (
    sel: (s: {
      updateAgent: typeof mockUpdateAgent;
      togglePin: typeof mockTogglePin;
      toggleMute: typeof mockToggleMute;
      updateConfig: typeof mockUpdateConfig;
    }) => unknown,
  ) => sel({ updateAgent: mockUpdateAgent, togglePin: mockTogglePin, toggleMute: mockToggleMute, updateConfig: mockUpdateConfig }),
}));
```

Add `mockToggleMute.mockClear();` to the `beforeEach` block (alongside `mockTogglePin.mockClear();` at line 61).

Add new test cases after the existing `"shows an Unpin item..."` test (after line 145):

```ts
  it("shows a Mute notifications item for an unmuted workspace and calls toggleMute on click", async () => {
    renderMenu(undefined, undefined, { muted: false });
    fireEvent.click(await screen.findByText("Mute notifications"));
    expect(mockToggleMute).toHaveBeenCalledWith("ws-1");
  });

  it("shows an Unmute notifications item for a muted workspace and calls toggleMute on click", async () => {
    renderMenu(undefined, undefined, { muted: true });
    expect(screen.queryByText("Mute notifications")).not.toBeInTheDocument();
    fireEvent.click(await screen.findByText("Unmute notifications"));
    expect(mockToggleMute).toHaveBeenCalledWith("ws-1");
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- WorkspaceContextMenu.test.tsx -t "notifications item"`
Expected: FAIL — `Unable to find an element with the text: Mute notifications`

- [ ] **Step 3: Add the icon imports**

In `apps/desktop/src/components/molecules/WorkspaceContextMenu.tsx`, update the lucide import (line 2):

```ts
import { Pencil, Trash2, Bot, Download, Pin, PinOff, Variable, Bell, BellOff } from "lucide-react";
```

- [ ] **Step 4: Read `toggleMute` from the store**

In the component body (line 27-28), add alongside `togglePin`:

```ts
  const togglePin = useWorkspaces((s) => s.togglePin);
  const toggleMute = useWorkspaces((s) => s.toggleMute);
```

- [ ] **Step 5: Add the menu item**

Right after the Pin/Unpin `ContextMenuItem` (lines 72-75):

```tsx
      <ContextMenuItem onClick={() => void togglePin(workspace.id)}>
        {workspace.pinned ? <PinOff className="size-3" /> : <Pin className="size-3" />}
        {workspace.pinned ? "Unpin" : "Pin"}
      </ContextMenuItem>

      <ContextMenuItem onClick={() => void toggleMute(workspace.id)}>
        {workspace.muted ? <Bell className="size-3" /> : <BellOff className="size-3" />}
        {workspace.muted ? "Unmute notifications" : "Mute notifications"}
      </ContextMenuItem>
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- WorkspaceContextMenu.test.tsx`
Expected: PASS (all tests in the file, including the two new ones)

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/components/molecules/WorkspaceContextMenu.tsx apps/desktop/src/components/molecules/WorkspaceContextMenu.test.tsx
git commit -m "feat(desktop): add mute/unmute notifications item to workspace context menu"
```

---

### Task 4: Muted icon on the workspace row

**Files:**
- Modify: `apps/desktop/src/components/molecules/WorkspaceRow.tsx:1-2, 149-166`
- Test: `apps/desktop/src/components/molecules/WorkspaceRow.test.tsx`

**Interfaces:**
- Consumes: `workspace.muted` (Task 1), already available as `workspace` is a full prop on `WorkspaceRow`.
- Produces: nothing new — visual-only addition.

- [ ] **Step 1: Write the failing tests**

In `apps/desktop/src/components/molecules/WorkspaceRow.test.tsx`, add after the existing `"does not show a bookmark icon when hasFlagged is omitted"` test (after line 316, find its closing `});`):

```ts
  it("shows a muted icon when the workspace is muted", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={makeWorkspace({ muted: true })} />);
    expect(screen.getByTitle("Notifications muted")).toBeInTheDocument();
  });

  it("does not show a muted icon when the workspace is not muted", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={makeWorkspace({ muted: false })} />);
    expect(screen.queryByTitle("Notifications muted")).not.toBeInTheDocument();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- WorkspaceRow.test.tsx -t "muted icon"`
Expected: FAIL — `Unable to find an element with the title: Notifications muted`

- [ ] **Step 3: Add the icon import**

In `apps/desktop/src/components/molecules/WorkspaceRow.tsx`, update the lucide import (line 2):

```ts
import { Check, X, Bookmark, BellOff } from "lucide-react";
```

- [ ] **Step 4: Render the icon**

In the row's trailing-icon cluster, right before the existing `hasFlagged` block (lines 162-166):

```tsx
            {workspace.muted && (
              <span title="Notifications muted">
                <BellOff className="size-2.5 text-muted-foreground/40" />
              </span>
            )}

            {hasFlagged && (
              <span title="Flagged for follow-up">
                <Bookmark className={`size-2.5 ${FLAGGED_COLOR}`} />
              </span>
            )}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- WorkspaceRow.test.tsx`
Expected: PASS (all tests in the file, including the two new ones)

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/components/molecules/WorkspaceRow.tsx apps/desktop/src/components/molecules/WorkspaceRow.test.tsx
git commit -m "feat(desktop): show a muted icon on muted workspace rows"
```

---

### Task 5: Full verification pass

**Files:** none (verification only)

- [ ] **Step 1: Run the full desktop test suite**

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS, no regressions

- [ ] **Step 2: Run typecheck**

Run: `pnpm -r typecheck`
Expected: PASS

- [ ] **Step 3: Manually exercise the feature**

Start the dev app (`pnpm tauri:dev`), right-click a workspace in the sidebar, click "Mute notifications", confirm the row shows the muted icon and the context menu now reads "Unmute notifications". Trigger a session transition (e.g. a session going blocked) in the muted workspace and confirm no toast/bell-badge change occurs; unmute and confirm notifications resume.
