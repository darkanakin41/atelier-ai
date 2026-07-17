# Per-Session Notification Mute Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user mute a single session pane's notifications while its sibling sessions in the same workspace still notify normally.

**Architecture:** A local, blueprint-persisted `muted` boolean on `Session`, toggled by a new `muteSession` store action that mirrors the existing `flagSession` action exactly (same persistence path via `persistSessions`, same "part of the restore blueprint" treatment). One additional enforcement gate in `useNotificationWatcher.ts`'s transition loop skips a muted session before any push/toast/system/sound side effect runs — independent of, and in addition to, the existing workspace-level mute gate. A header icon button next to the existing Flag button toggles it.

**Tech Stack:** React 19 + TypeScript, Zustand (`store/workspaces.ts`), Vitest + Testing Library.

## Global Constraints

- `muted` is part of the restore blueprint, exactly like `flagged`: persisted via `persistSessions`, cleared as `undefined` (not `false`) to keep blueprints clean (spec §1, §2).
- Full mute means zero Notification Center log entries, zero unread-badge contribution, zero toast/system/sound for that session's transitions (spec goal).
- Session mute and workspace mute are independent, sequential gates — neither depends on the other (spec §3, Scope boundary).
- No Settings-screen list of muted sessions, no "muted" indicator inside `NotificationCenter.tsx` (spec §Scope boundary).
- Every native form control needs an `id`/`name` + label — not applicable here (no new form fields); the new icon button needs an accessible `title`, per project convention (mirrors the existing Flag button).

---

### Task 1: `muted` field on `Session` + `muteSession` store action

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts:8` (add field next to `flagged`)
- Modify: `apps/desktop/src/store/workspaces.ts:185` (action type), `:1079-1093` (add action next to `flagSession`)
- Test: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Produces: `Session.muted?: boolean`, `muteSession(workspaceId: string, sessionId: string, muted: boolean): void` on the `useWorkspaces` store — consumed by Task 2 (blueprint round-trip reads `session.muted`), Task 3 (notification gate reads `session.muted`), Task 5 (calls the action).

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/store/workspaces.test.ts`, immediately after the existing `it("flagSession is a no-op for an unknown sessionId", ...)` block (after line 1524, before the next test):

```ts
  it("muteSession sets the muted field on the session", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().muteSession(id, sid, true);
    expect(findLeaf(layoutOf(id).root, sid)?.session.muted).toBe(true);
  });

  it("muteSession clears the muted field when passed false", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().muteSession(id, sid, true);
    useWorkspaces.getState().muteSession(id, sid, false);
    expect(findLeaf(layoutOf(id).root, sid)?.session.muted).toBeUndefined();
  });

  it("muteSession is a no-op for an unknown workspaceId", () => {
    const id = seedActiveWorkspace();
    const before = layoutOf(id);
    useWorkspaces.getState().muteSession("nonexistent-ws", "any-session", true);
    expect(layoutOf(id)).toBe(before);
  });

  it("muteSession is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const rootBefore = layoutOf(id).root;
    useWorkspaces.getState().muteSession(id, "nonexistent-session", true);
    expect(layoutOf(id).root).toBe(rootBefore);
  });
```

Add to `apps/desktop/src/store/workspaces.test.ts`, immediately after the existing `it("flagSession does not persist when the flag value is unchanged", ...)` block (after line 2008, before the `markClaudeSessionStarted persists...` test):

```ts
  it("muteSession persists the blueprint with the muted field", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().muteSession("ws-1", sid, true);

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root.muted).toBe(true);
  });

  it("muteSession does not persist when the muted value is unchanged", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    useWorkspaces.getState().muteSession("ws-1", sid, true);
    const stateBefore = useWorkspaces.getState();
    mockSet.mockClear();

    useWorkspaces.getState().muteSession("ws-1", sid, true);

    expect(mockSet).not.toHaveBeenCalled();
    expect(useWorkspaces.getState()).toBe(stateBefore);
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts -t muteSession`
Expected: FAIL — `useWorkspaces.getState().muteSession is not a function`

- [ ] **Step 3: Add the `muted` field to the `Session` type**

In `apps/desktop/src/lib/workspaceTypes.ts`, right after the `flagged` field (line 8):

```ts
  flagged?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  muted?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
```

- [ ] **Step 4: Add `muteSession` to the store's action type**

In `apps/desktop/src/store/workspaces.ts`, right after `flagSession: (workspaceId: string, sessionId: string, flagged: boolean) => void;` (line 185):

```ts
  flagSession: (workspaceId: string, sessionId: string, flagged: boolean) => void;
  muteSession: (workspaceId: string, sessionId: string, muted: boolean) => void;
```

- [ ] **Step 5: Implement `muteSession`**

In `apps/desktop/src/store/workspaces.ts`, right after the `flagSession` implementation (lines 1079-1093):

```ts
  flagSession: (workspaceId, sessionId, flagged) => {
    // flagged is part of the restore blueprint — persist immediately.
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const next = flagged || undefined;
      const existing = findLeaf(layout.root, sessionId)?.session;
      if (!existing || existing.flagged === next) return s;
      const root = replaceSession(layout.root, sessionId, (sess) => ({ ...sess, flagged: next }));
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  muteSession: (workspaceId, sessionId, muted) => {
    // muted is part of the restore blueprint — persist immediately, same as flagSession.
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

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts -t muteSession`
Expected: PASS (6 tests)

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(desktop): add per-session muted field and muteSession action"
```

---

### Task 2: `muted` round-trips through the restore blueprint

**Files:**
- Modify: `apps/desktop/src/lib/sessionRestore.ts:13` (blueprint type), `:42` (`nodeToBlueprint`), `:73` (`blueprintToNode`)
- Test: `apps/desktop/src/lib/sessionRestore.test.ts`

**Interfaces:**
- Consumes: `Session.muted` (Task 1).
- Produces: no new exports — `RestorableNode` gains a `muted?: boolean` field, consumed by nothing outside this file (the field flows through `toBlueprint`/`rehydrate` automatically once present).

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/lib/sessionRestore.test.ts`, immediately after the existing `it("does not set flagged on a session that was not flagged", ...)` block (after line 188, before the `describe` block's closing `});` on line 189):

```ts
  it("round-trips a muted session", () => {
    const mutedLeaf: LeafNode = {
      id: "n-a", type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "working", muted: true },
    };
    const layout: WorkspaceLayout = { root: mutedLeaf, activeSessionId: "a" };
    const { root } = rehydrate(toBlueprint(layout));
    expect((root as LeafNode).session.muted).toBe(true);
  });

  it("does not set muted on a session that was not muted", () => {
    const unmutedLeaf: LeafNode = {
      id: "n-a", type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "working" },
    };
    const layout: WorkspaceLayout = { root: unmutedLeaf, activeSessionId: "a" };
    const { root } = rehydrate(toBlueprint(layout));
    expect((root as LeafNode).session.muted).toBeUndefined();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- sessionRestore.test.ts -t muted`
Expected: FAIL — `expect(received).toBe(true)` receives `undefined` (the field isn't carried through the blueprint yet)

- [ ] **Step 3: Add `muted` to the blueprint type**

In `apps/desktop/src/lib/sessionRestore.ts`, in the `RestorableNode` leaf variant, right after `flagged?: boolean;` (line 13):

```ts
      flagged?: boolean;
      muted?: boolean;
```

- [ ] **Step 4: Carry `muted` through `nodeToBlueprint`**

In `apps/desktop/src/lib/sessionRestore.ts`, in `nodeToBlueprint`, right after `flagged: node.session.flagged,` (line 42):

```ts
      flagged: node.session.flagged,
      muted: node.session.muted,
```

- [ ] **Step 5: Carry `muted` through `blueprintToNode`**

In `apps/desktop/src/lib/sessionRestore.ts`, in `blueprintToNode`'s `makeLeaf(...)` call, right after `flagged: bp.flagged,` (line 73):

```ts
      flagged: bp.flagged,
      muted: bp.muted,
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- sessionRestore.test.ts`
Expected: PASS, no regressions

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/lib/sessionRestore.ts apps/desktop/src/lib/sessionRestore.test.ts
git commit -m "feat(desktop): carry muted through the session restore blueprint"
```

---

### Task 3: Gate notification dispatch on session `muted` in `useNotificationWatcher`

**Files:**
- Modify: `apps/desktop/src/lib/useNotificationWatcher.ts:1-100`
- Test: `apps/desktop/src/lib/useNotificationWatcher.test.tsx`

**Interfaces:**
- Consumes: `Session.muted` (Task 1), via the already-collected `sessions` leaves in the transition loop.
- Produces: no new exports — behavioral change only, verified by test. Internally, `buildMessage`'s signature changes from `(t, state, ws)` to `(t, ws, sessions)` (the `state` param becomes unused once `sessions` is computed once in the loop and passed in, instead of being recomputed inside `buildMessage`).

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/lib/useNotificationWatcher.test.tsx`, immediately after the existing `it("still notifies an unmuted workspace (regression guard)", ...)` block (after line 214, before the `"still notifies a non-focused pane..."` test):

```ts
  it("does nothing for a transition on a muted session", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.layouts.w2 = {
      root: makeLeaf({ sessionId: "s1", status: "blocked", name: "agent", muted: true } as unknown as Session),
      activeSessionId: "s1",
    };
    subscribeListener!(state, prev);

    expect(mockPush).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("stays fully silent on a muted session even when sound is enabled", () => {
    setSettings({ sound: true });
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.layouts.w2 = {
      root: makeLeaf({ sessionId: "s1", status: "blocked", name: "agent", muted: true } as unknown as Session),
      activeSessionId: "s1",
    };
    subscribeListener!(state, prev);

    expect(mockPush).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("still notifies an unmuted session (regression guard)", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.layouts.w2 = {
      root: makeLeaf({ sessionId: "s1", status: "blocked", name: "agent", muted: false } as unknown as Session),
      activeSessionId: "s1",
    };
    subscribeListener!(state, prev);

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledTimes(1);
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- useNotificationWatcher.test.tsx -t "muted session"`
Expected: FAIL — `mockPush`/`toast` called despite `muted: true` (no session-level gate exists yet)

- [ ] **Step 3: Add the session-mute gate and thread `sessions` through `buildMessage`**

In `apps/desktop/src/lib/useNotificationWatcher.ts`, add the `Session` type import right after the existing `collectLeaves` import (line 9):

```ts
import { collectLeaves } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";
```

Replace the `for` loop body's opening (lines 51-59):

```ts
      for (const t of transitions) {
        const ws = state.workspaces.find((w) => w.id === t.workspaceId);
        // Mute is a deliberate full-silence gate: it skips the workspace
        // entirely (notification-center log included) before any of the
        // "stays ungated" logging below runs. The skip is intentional — don't
        // "restore" logging for muted workspaces.
        if (ws?.muted) continue;

        const { title, body, workspaceName, label, status } = buildMessage(t, state, ws);
```

with:

```ts
      for (const t of transitions) {
        const ws = state.workspaces.find((w) => w.id === t.workspaceId);
        // Mute is a deliberate full-silence gate: it skips the workspace
        // entirely (notification-center log included) before any of the
        // "stays ungated" logging below runs. The skip is intentional — don't
        // "restore" logging for muted workspaces.
        if (ws?.muted) continue;

        const sessions = collectLeaves(state.layouts[t.workspaceId]?.root ?? null).map((l) => l.session);
        const session = sessions.find((s) => s.sessionId === t.sessionId);
        // Same full-silence gate as workspace mute, one level down — independent
        // of workspace mute, checked in sequence.
        if (session?.muted) continue;

        const { title, body, workspaceName, label, status } = buildMessage(t, ws, sessions);
```

Replace `buildMessage` (lines 86-100):

```ts
function buildMessage(
  t: Transition,
  state: ReturnType<typeof useWorkspaces.getState>,
  ws: ReturnType<typeof useWorkspaces.getState>["workspaces"][number] | undefined,
) {
  const sessions = collectLeaves(state.layouts[t.workspaceId]?.root ?? null).map((l) => l.session);
  const idx = sessions.findIndex((s) => s.sessionId === t.sessionId);
  const session = sessions[idx];
  const label = session?.name ?? (sessions.length > 1 ? `#${String(idx + 1).padStart(2, "0")}` : "");
  const workspaceName = ws?.name ?? "Workspace";
  const status = t.status === "blocked" ? "Needs your input" : "Finished";
  const title = workspaceName;
  const body = label ? `${label} — ${status}` : status;
  return { title, body, workspaceName, label, status };
}
```

with:

```ts
function buildMessage(
  t: Transition,
  ws: ReturnType<typeof useWorkspaces.getState>["workspaces"][number] | undefined,
  sessions: Session[],
) {
  const idx = sessions.findIndex((s) => s.sessionId === t.sessionId);
  const session = sessions[idx];
  const label = session?.name ?? (sessions.length > 1 ? `#${String(idx + 1).padStart(2, "0")}` : "");
  const workspaceName = ws?.name ?? "Workspace";
  const status = t.status === "blocked" ? "Needs your input" : "Finished";
  const title = workspaceName;
  const body = label ? `${label} — ${status}` : status;
  return { title, body, workspaceName, label, status };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- useNotificationWatcher.test.tsx`
Expected: PASS (all tests in the file, including the three new ones, no regressions from the `buildMessage` signature change)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/useNotificationWatcher.ts apps/desktop/src/lib/useNotificationWatcher.test.tsx
git commit -m "feat(desktop): skip notification dispatch for muted sessions"
```

---

### Task 4: "Mute notifications" icon button on the session pane header

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx:1-3, 54, 134-137, 328-341`
- Test: `apps/desktop/src/components/SessionPane.test.tsx`

**Interfaces:**
- Consumes: `Session.muted` (Task 1), already available as `session` is a full prop on `SessionPane`.
- Produces: new `onMute?: (muted: boolean) => void` prop on `SessionPane` — consumed by Task 5.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/components/SessionPane.test.tsx`, immediately after the existing `describe("SessionPane flag button", ...)` block (after line 696, find its closing `});`):

```ts
describe("SessionPane mute button", () => {
  it("shows the Mute notifications title for an unmuted session", () => {
    render(<SessionPane {...baseProps} session={makeSession({ muted: false })} />);
    expect(screen.getByTitle(/^Mute notifications$/)).toBeInTheDocument();
  });

  it("calls onMute(true) when session is not muted and button is clicked", () => {
    const onMute = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ muted: false })} onMute={onMute} />);
    fireEvent.click(screen.getByTitle(/^Mute notifications$/));
    expect(onMute).toHaveBeenCalledWith(true);
  });

  it("calls onMute(false) when session is muted and button is clicked", () => {
    const onMute = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ muted: true })} onMute={onMute} />);
    fireEvent.click(screen.getByTitle(/^Unmute notifications$/));
    expect(onMute).toHaveBeenCalledWith(false);
  });

  it("shows the Unmute notifications title for a muted session", () => {
    render(<SessionPane {...baseProps} session={makeSession({ muted: true })} />);
    expect(screen.getByTitle(/^Unmute notifications$/)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- SessionPane.test.tsx -t "mute button"`
Expected: FAIL — `Unable to find an element with the title: /^Mute notifications$/`

- [ ] **Step 3: Add the icon imports**

In `apps/desktop/src/components/SessionPane.tsx`, update the lucide import (line 3):

```ts
import { GripVertical, Download, X, RotateCcw, Maximize2, Minimize2, SplitSquareHorizontal, SplitSquareVertical, Bookmark, BookmarkCheck, Bell, BellOff, Pencil } from "lucide-react";
```

- [ ] **Step 4: Add the `onMute` prop**

In `apps/desktop/src/components/SessionPane.tsx`, in the `Props` type, right after `onFlag?: (flagged: boolean) => void;` (line 54):

```ts
  onFlag?: (flagged: boolean) => void;
  onMute?: (muted: boolean) => void;
```

- [ ] **Step 5: Add the `handleMute` handler**

In `apps/desktop/src/components/SessionPane.tsx`, right after `handleFlag` (lines 134-137):

```ts
  const handleFlag = (e: React.MouseEvent) => {
    e.stopPropagation();
    onFlag?.(!session.flagged);
  };

  const handleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    onMute?.(!session.muted);
  };
```

- [ ] **Step 6: Add the button**

In `apps/desktop/src/components/SessionPane.tsx`, right after the existing Flag `<button>` block, still inside the same icon-row `<div>` (lines 328-341):

```tsx
        <button
          type="button"
          onClick={handleFlag}
          className={cn(
            "rounded p-0.5 transition-colors hover:bg-muted/60",
            session.flagged
              ? `${FLAGGED_COLOR} hover:text-sky-300`
              : "text-muted-foreground/50 hover:text-foreground",
          )}
          tabIndex={-1}
          title={session.flagged ? "Clear follow-up flag" : "Flag for follow-up"}
        >
          {session.flagged ? <BookmarkCheck className="size-3" /> : <Bookmark className="size-3" />}
        </button>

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
      </div>
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- SessionPane.test.tsx`
Expected: PASS (all tests in the file, including the four new ones)

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat(desktop): add mute/unmute notifications button to session pane header"
```

---

### Task 5: Wire `muteSession` into `App.tsx`

**Files:**
- Modify: `apps/desktop/src/App.tsx:76, 603`
- Modify: `apps/desktop/src/App.test.tsx:86, 301` (mock stub, for wiring safety only — no dedicated behavior test, mirroring how `flagSession`'s wiring itself has no dedicated App-level test beyond the mock stub)

**Interfaces:**
- Consumes: `useWorkspaces((s) => s.muteSession)` (Task 1), `SessionPane`'s `onMute` prop (Task 4).
- Produces: no new exports — UI wiring only.

- [ ] **Step 1: Add the store binding**

In `apps/desktop/src/App.tsx`, right after `const flagSession = useWorkspaces((s) => s.flagSession);` (line 76):

```ts
  const flagSession = useWorkspaces((s) => s.flagSession);
  const muteSession = useWorkspaces((s) => s.muteSession);
```

- [ ] **Step 2: Wire the prop**

In `apps/desktop/src/App.tsx`, right after `onFlag={(flagged) => flagSession(wsId, session.sessionId, flagged)}` (line 603):

```tsx
                                  onFlag={(flagged) => flagSession(wsId, session.sessionId, flagged)}
                                  onMute={(muted) => muteSession(wsId, session.sessionId, muted)}
```

- [ ] **Step 3: Add the mock stub in `App.test.tsx`**

In `apps/desktop/src/App.test.tsx`, right after `flagSession: vi.fn(),` in the hoisted `mockStore` (line 86):

```ts
  flagSession: vi.fn(),
  muteSession: vi.fn(),
```

Right after `mockStore.flagSession.mockReset();` in the `afterEach`/`beforeEach` reset block (line 301):

```ts
  mockStore.flagSession.mockReset();
  mockStore.muteSession.mockReset();
```

- [ ] **Step 4: Run the App test suite to verify no regressions**

Run: `pnpm --filter @atelier/desktop test -- App.test.tsx`
Expected: PASS, no regressions

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/App.tsx apps/desktop/src/App.test.tsx
git commit -m "feat(desktop): wire muteSession into the session pane"
```

---

### Task 6: Full verification pass

**Files:** none (verification only)

- [ ] **Step 1: Run the full desktop test suite**

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS, no regressions

- [ ] **Step 2: Run typecheck**

Run: `pnpm -r typecheck`
Expected: PASS

- [ ] **Step 3: Manually exercise the feature**

Start the dev app (`pnpm tauri:dev`), open a workspace with two or more session panes. Click the new Bell icon on one pane's header, confirm it switches to a filled BellOff icon and the title flips to "Unmute notifications". Trigger a status transition (e.g. that session going blocked) and confirm no toast/notification-center entry appears for it, while a transition on a sibling unmuted pane in the same workspace still notifies normally. Unmute and confirm notifications resume for that pane.
