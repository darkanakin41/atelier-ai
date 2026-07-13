# Tool Run Session Pane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the `ScriptDrawer` strip (a single raw PTY rendered below the whole workspace) with real session panes, so running a tool (npm script, make target) from the workspace panel behaves exactly like any other session pane — split into the tree, full `SessionPane` chrome, close-confirmation while running.

**Architecture:** Add a new `"script"` session kind carrying its own `scriptCommand`/`scriptArgs`/`scriptCwd`. A new `runScript` store action either focuses an existing non-exited pane with the same tool name, or splits a new leaf onto the *workspace root* (not the focused pane) via a new `appendRootSplit` pane-tree helper. `App.tsx` is rewired to call this action instead of maintaining separate drawer state, and `ScriptDrawer.tsx` is deleted.

**Tech Stack:** React 19 + TypeScript, Zustand (`useWorkspaces` store), Vitest + Testing Library.

## Global Constraints

- Script sessions are excluded from the restore blueprint (app restart must not relaunch a dev server) — prune them the same way `"watch"` sessions already are.
- Placement always splits the *workspace root*, never the focused pane, regardless of what's currently focused.
- Re-running the same tool name while its pane is still running (non-`exited`) focuses the existing pane instead of creating a duplicate.
- No new icon set or bespoke UI — reuse existing `SessionPane` chrome; only the label-fallback badge gets a `"TOOL"` case.
- `reduceStatus` requires no new branch — a `"script"` kind must fall through to the same default switch branch `"agent"` already uses (confirmed by design: `started`→`working`, `exited`→`exited`).

---

### Task 1: Add the `"script"` session kind to the type system

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts`
- Modify: `apps/desktop/src/lib/sessionStatus.ts`
- Test: `apps/desktop/src/lib/sessionStatus.test.ts`

**Interfaces:**
- Produces: `Session["kind"]` and `SessionKind` both include `"script"`; `Session` gains `scriptCommand?: string`, `scriptArgs?: string[]`, `scriptCwd?: string`.

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/lib/sessionStatus.test.ts`, after the existing `describe("reduceStatus (watch)", ...)` block (before `describe("aggregateStatus", ...)`):

```ts
describe("reduceStatus (script)", () => {
  it("behaves like agent: started -> working, exited -> exited", () => {
    expect(reduceStatus("idle", "started", "script")).toBe("working");
    expect(reduceStatus("working", "exited", "script")).toBe("exited");
    expect(reduceStatus("exited", "started", "script")).toBe("working");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test sessionStatus.test.ts`
Expected: FAIL — TypeScript error, `"script"` is not assignable to parameter of type `SessionKind`.

- [ ] **Step 3: Widen the type unions**

In `apps/desktop/src/lib/sessionStatus.ts`, change:

```ts
export type SessionKind = "agent" | "terminal" | "watch";
```

to:

```ts
export type SessionKind = "agent" | "terminal" | "watch" | "script";
```

Do not touch the `reduceStatus` function body — its default `switch` branch (used today for `"agent"`) already produces the required `started`→`working`/`exited`→`exited` behavior for any kind not explicitly special-cased as `"terminal"` or `"watch"`.

In `apps/desktop/src/lib/workspaceTypes.ts`, change:

```ts
export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "watch";
```

to:

```ts
export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "watch" | "script";
```

and add three new optional fields to the `Session` type, immediately after the existing `watchSessionId` field:

```ts
  // The backend session id being mirrored; only set when kind === "watch".
  watchSessionId?: string;
  // The tool invocation for a script-kind pane (an npm script, a make target,
  // or an ssh-wrapped remote invocation); only set when kind === "script".
  scriptCommand?: string;
  scriptArgs?: string[];
  scriptCwd?: string;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test sessionStatus.test.ts`
Expected: PASS (all tests in the file, including the new `"reduceStatus (script)"` block)

- [ ] **Step 5: Typecheck**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: no new errors (this step only widens unions and adds optional fields, so no existing call site should break)

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/lib/sessionStatus.ts apps/desktop/src/lib/sessionStatus.test.ts
git commit -m "feat(sessions): add script session kind to the type system"
```

---

### Task 2: `appendRootSplit` pane-tree helper

**Files:**
- Modify: `apps/desktop/src/lib/paneTree.ts`
- Test: `apps/desktop/src/lib/paneTree.test.ts`

**Interfaces:**
- Consumes: `PaneNode`, `SplitDirection`, `Session` (from `@/lib/workspaceTypes`); `makeLeaf` (already in `paneTree.ts`).
- Produces: `appendRootSplit(root: PaneNode | null, direction: SplitDirection, newSession: Session, newSize: number): PaneNode` — wraps the entire current root and a new leaf for `newSession` in one `SplitNode` sized `[1 - newSize, newSize]`; returns just the new leaf when `root` is `null`.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/lib/paneTree.test.ts`, after the existing `describe("pruneKind", ...)` block:

```ts
describe("appendRootSplit", () => {
  it("returns just the new leaf when root is null", () => {
    const s = session("new");
    const result = appendRootSplit(null, "vertical", s, 0.3);
    expect(result.type).toBe("leaf");
    expect((result as LeafNode).session).toBe(s);
  });

  it("wraps an existing single leaf and the new leaf in a split, sized [1 - newSize, newSize]", () => {
    const existing = leaf("a");
    const s = session("new");
    const result = appendRootSplit(existing, "vertical", s, 0.3) as SplitNode;
    expect(result.type).toBe("split");
    expect(result.direction).toBe("vertical");
    expect(result.children).toEqual([existing, expect.objectContaining({ type: "leaf", session: s })]);
    expect(result.sizes).toEqual([0.7, 0.3]);
  });

  it("wraps an existing split tree whole, without touching its internal children", () => {
    const existingSplit = split("horizontal", [leaf("a"), leaf("b")]);
    const s = session("new");
    const result = appendRootSplit(existingSplit, "vertical", s, 0.25) as SplitNode;
    expect(result.direction).toBe("vertical");
    expect(result.children[0]).toBe(existingSplit);
    expect(result.sizes).toEqual([0.75, 0.25]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test paneTree.test.ts`
Expected: FAIL — `appendRootSplit` is not exported from `@/lib/paneTree`.

- [ ] **Step 3: Implement `appendRootSplit`**

Add to `apps/desktop/src/lib/paneTree.ts`, after `pruneKind`:

```ts
// Wraps the entire current root (whatever pane or split tree already exists)
// and a new leaf for `newSession` in one split, sized [1 - newSize, newSize].
// Unlike splitLeaf, this always targets the workspace root, not a focused leaf.
export function appendRootSplit(
  root: PaneNode | null,
  direction: SplitDirection,
  newSession: Session,
  newSize: number,
): PaneNode {
  const newLeaf = makeLeaf(newSession);
  if (!root) return newLeaf;
  return {
    id: crypto.randomUUID(),
    type: "split",
    direction,
    children: [root, newLeaf],
    sizes: [1 - newSize, newSize],
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test paneTree.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/paneTree.ts apps/desktop/src/lib/paneTree.test.ts
git commit -m "feat(panes): add appendRootSplit for whole-workspace pane splits"
```

---

### Task 3: `runScript` store action + persistence pruning

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts`
- Test: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Consumes: `appendRootSplit` (Task 2), `Session["kind"] === "script"` (Task 1), existing `makeSession`, `collectLeaves`, `sessionCountOf`, `persistCache`, `persistSessions`, `schedulePersist`, `pruneKind`.
- Produces: `runScript(workspaceId: string, spec: { name: string; command: string; args: string[]; cwd: string | undefined }): void` on the `useWorkspaces` store.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/store/workspaces.test.ts`, inside the `describe("tree layout actions", ...)` block (which already defines `seedActiveWorkspace`), directly after the existing `"splitPane splits a specific pane..."` test:

```ts
  it("runScript creates a script-kind leaf carrying the invocation", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });
    const leaf = leavesOf(id)[0];
    expect(leaf.session.kind).toBe("script");
    expect(leaf.session.name).toBe("dev");
    expect(leaf.session.scriptCommand).toBe("pnpm");
    expect(leaf.session.scriptArgs).toEqual(["run", "dev"]);
    expect(leaf.session.scriptCwd).toBe("/repo");
  });

  it("runScript splits the whole root, not the focused leaf", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id); // seed an existing agent pane, focused
    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });
    expect(layoutOf(id).root?.type).toBe("split");
    const leaves = leavesOf(id);
    expect(leaves).toHaveLength(2);
    expect(leaves.some((l) => l.session.kind === "agent")).toBe(true);
    expect(leaves.some((l) => l.session.kind === "script")).toBe(true);
    // the new script pane is focused
    expect(layoutOf(id).activeSessionId).toBe(leaves.find((l) => l.session.kind === "script")?.session.sessionId);
  });

  it("runScript focuses an existing non-exited pane with the same name instead of duplicating", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });
    useWorkspaces.getState().addSession(id); // steal focus onto a different pane
    const scriptSessionId = leavesOf(id).find((l) => l.session.kind === "script")!.session.sessionId;

    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });

    expect(leavesOf(id)).toHaveLength(2); // no new pane created
    expect(layoutOf(id).activeSessionId).toBe(scriptSessionId);
  });

  it("runScript creates a new pane if the prior same-named pane has exited", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });
    const firstId = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, firstId, "exited");

    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });

    expect(leavesOf(id)).toHaveLength(2);
    expect(sessionStatusOf(id, firstId)).toBe("exited");
  });
```

Add to the persistence `describe` block containing `"persistSessions drops watch leaves from the saved blueprint"` (same block as `seedActiveWorkspace`-less tests using `makeWs`/`open`/`setLastCallFor`), directly after that test:

```ts
  it("persistSessions drops script leaves from the saved blueprint", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().runScript("ws-1", { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root).toBeNull();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test workspaces.test.ts`
Expected: FAIL — `useWorkspaces.getState().runScript` is not a function.

- [ ] **Step 3: Add `runScript` to the store type and implementation**

In `apps/desktop/src/store/workspaces.ts`, add to the `State` type, directly after `addWatchSession`:

```ts
  addWatchSession: (workspaceId: string, watchSessionId: string) => void;
  runScript: (workspaceId: string, spec: { name: string; command: string; args: string[]; cwd: string | undefined }) => void;
```

Add the implementation directly after the existing `addWatchSession: (workspaceId, watchSessionId) => { ... },` action body:

```ts
  runScript: (workspaceId, spec) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    let focusedExisting = false;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const existing = collectLeaves(layout.root).find(
        (l) => l.session.kind === "script" && l.session.status !== "exited" && l.session.name === spec.name,
      );
      if (existing) {
        focusedExisting = true;
        return {
          layouts: { ...s.layouts, [workspaceId]: { ...layout, activeSessionId: existing.session.sessionId } },
        };
      }
      const session: Session = {
        ...makeSession("script"),
        name: spec.name,
        scriptCommand: spec.command,
        scriptArgs: spec.args,
        scriptCwd: spec.cwd,
      };
      const root = appendRootSplit(layout.root, "vertical", session, 0.3);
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
```

Add `appendRootSplit` to the existing `paneTree` import at the top of the file:

```ts
import { collectLeaves, makeLeaf, splitLeaf, removeLeaf, dropLeaf, resizeChild, replaceSession, pruneKind, findLeaf, appendRootSplit } from "@/lib/paneTree";
```

- [ ] **Step 4: Prune `"script"` leaves from persisted blueprints**

In `persistSessions` (`apps/desktop/src/store/workspaces.ts`), change:

```ts
    const root = pruneKind(layout.root, "watch");
```

to:

```ts
    const root = pruneKind(pruneKind(layout.root, "watch"), "script");
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test workspaces.test.ts`
Expected: PASS (all tests in the file, including the 5 new ones)

- [ ] **Step 6: Typecheck**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: no new errors

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(workspaces): add runScript action for script-kind session panes"
```

---

### Task 4: Wire tool runs into the pane tree; delete `ScriptDrawer`

**Files:**
- Modify: `apps/desktop/src/App.tsx`
- Modify: `apps/desktop/src/components/SessionPane.tsx`
- Modify: `apps/desktop/src/App.test.tsx`
- Delete: `apps/desktop/src/components/ScriptDrawer.tsx`

**Interfaces:**
- Consumes: `runScript` (Task 3), `Session["kind"] === "script"` + `scriptCommand`/`scriptArgs`/`scriptCwd` (Task 1).
- Produces: no new exports; this task only rewires existing UI.

- [ ] **Step 1: Add the `"script"` label fallback to `SessionPane`**

In `apps/desktop/src/components/SessionPane.tsx`, find the line:

```ts
    session.kind === "terminal" ? "SHELL" : session.kind === "watch" ? "WATCH" : `#${String(index + 1).padStart(2, "0")}`;
```

and change it to:

```ts
    session.kind === "terminal"
      ? "SHELL"
      : session.kind === "watch"
        ? "WATCH"
        : session.kind === "script"
          ? "TOOL"
          : `#${String(index + 1).padStart(2, "0")}`;
```

- [ ] **Step 2: Add the `"script"` command-resolution branch in `App.tsx`**

Find the `cmd` computation inside the `renderLeaf` callback (`apps/desktop/src/App.tsx`):

```tsx
                            const cmd =
                              session.kind === "terminal"
                                ? buildTerminalCommand(ws.folder, ws.remoteHost)
                                : session.kind === "watch"
                                  ? { command: "", args: [] as string[], cwd: undefined }
                                  : buildCommand(
                                      ws.agentId, ws.folder, ws.remoteHost, remoteStatus,
                                      session.launchOptions, session.initialPrompt,
                                      resolveClaudeSessionArg(session),
                                    );
```

Replace with:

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

- [ ] **Step 3: Wire up `runScript` and remove the drawer state**

In `apps/desktop/src/App.tsx`, add a store hook next to the other `useWorkspaces` selectors, directly after `const addWatchSession = useWorkspaces((s) => s.addWatchSession);`:

```tsx
  const runScript = useWorkspaces((s) => s.runScript);
```

Remove the `ScriptDrawer` import:

```tsx
import { ScriptDrawer, type DrawerScript } from "@/components/ScriptDrawer";
```

Remove the drawer state and its close handler:

```tsx
  const [drawerScripts, setDrawerScripts] = useState<Record<string, DrawerScript>>({});

  const closeDrawer = useCallback((wsId: string) => {
    setDrawerScripts((prev) => {
      const next = { ...prev };
      delete next[wsId];
      return next;
    });
  }, []);

```

- [ ] **Step 4: Remove the drawer render block and rewire `onRunScript`**

Remove the drawer render block (currently directly below the `<StatusBar ... />` element, before the closing `</div></section>`):

```tsx
          {Object.keys(drawerScripts).length > 0 && (() => {
            const activeDrawer = activeId ? drawerScripts[activeId] : undefined;
            return (
              <div className={`relative h-56 shrink-0 ${!activeDrawer ? "invisible" : ""}`}>
                {Object.entries(drawerScripts).map(([wsId, script]) => (
                  <div
                    key={wsId}
                    className={`absolute inset-0 flex flex-col ${wsId !== activeId ? "invisible pointer-events-none" : ""}`}
                  >
                    <ScriptDrawer
                      script={script}
                      onClose={() => closeDrawer(wsId)}
                    />
                  </div>
                ))}
              </div>
            );
          })()}
```

Replace the `WorkspacePanel`'s `onRunScript` prop:

```tsx
              onRunScript={(spec) => {
              if (!activeId) return;
              setDrawerScripts((prev) => ({
                ...prev,
                [activeId]: { ...spec, sessionId: crypto.randomUUID(), workspaceId: activeId },
              }));
            }}
```

with:

```tsx
              onRunScript={(spec) => { if (activeId) runScript(activeId, spec); }}
```

- [ ] **Step 5: Delete `ScriptDrawer.tsx`**

```bash
rm apps/desktop/src/components/ScriptDrawer.tsx
```

- [ ] **Step 6: Update `App.test.tsx` mocks**

In `apps/desktop/src/App.test.tsx`, remove the now-dangling mock (the component no longer exists):

```tsx
vi.mock("@/components/ScriptDrawer", () => ({ ScriptDrawer: () => <div /> }));
```

Add `runScript: vi.fn(),` to the `mockStore` object, directly after `addWatchSession: vi.fn(),`.

- [ ] **Step 7: Typecheck and run the full desktop test suite**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: no errors — confirms no other file imports `ScriptDrawer`/`DrawerScript`.

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS across the full suite (App.test.tsx, WorkspacePanel.test.tsx unaffected since its `onRunScript` prop contract didn't change, SessionPane tests, workspaces.test.ts, paneTree.test.ts, sessionStatus.test.ts)

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/App.tsx apps/desktop/src/App.test.tsx apps/desktop/src/components/SessionPane.tsx
git rm apps/desktop/src/components/ScriptDrawer.tsx
git commit -m "feat(app): run tools as script session panes instead of a bottom drawer"
```

---

## Post-plan verification

After Task 4, manually launch the app (`pnpm tauri:dev` from `apps/desktop/`), open a workspace with an npm `package.json`, and click "Run" on a script (e.g. `dev`):

- A new pane should split off the bottom of the workspace root at ~30% height, showing the tool's output with full `SessionPane` chrome (status dot, drag handle, close button).
- Clicking "Run" again on the same script while it's still running should just focus the existing pane, not start a second instance.
- Closing the pane while the tool is running should prompt "Close running session?".
- Restarting the app should not restore the tool-run pane.
