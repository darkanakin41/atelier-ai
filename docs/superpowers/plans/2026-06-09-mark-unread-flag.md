# Mark Unread / Flag Session Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a user-driven `flagged` boolean to sessions so users can mark a session "needs follow-up" independently of the automatic status machine, with the flag persisted across restarts and surfaced in the sidebar.

**Architecture:** Add `flagged?: boolean` to the `Session` type and the `RestorableNode` blueprint so it survives serialization. A `flagSession` store action (mirrors `renameSession`) mutates the field and schedules a persist. `SessionPane` gains a bookmark toggle button; `WorkspaceRow` gains a flag indicator when any session in that workspace is flagged.

**Tech Stack:** TypeScript, Zustand, Tauri `LazyStore` (JSON), React 19, Tailwind v4, lucide-react, Vitest + Testing Library

---

## File map

| Action | Path |
|--------|------|
| Modify | `apps/desktop/src/lib/workspaceTypes.ts` |
| Modify | `apps/desktop/src/lib/sessionRestore.ts` |
| Modify | `apps/desktop/src/store/workspaces.ts` |
| Modify | `apps/desktop/src/components/SessionPane.tsx` |
| Modify | `apps/desktop/src/App.tsx` |
| Modify | `apps/desktop/src/components/molecules/WorkspaceRow.tsx` |
| Modify | `apps/desktop/src/components/Sidebar.tsx` |
| Extend | `apps/desktop/src/lib/sessionRestore.test.ts` |
| Extend | `apps/desktop/src/store/workspaces.test.ts` |
| Extend | `apps/desktop/src/components/SessionPane.test.tsx` |
| Extend | `apps/desktop/src/components/molecules/WorkspaceRow.test.tsx` |

---

## Task 1: Add `flagged` to `Session` and `RestorableNode`

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts`
- Modify: `apps/desktop/src/lib/sessionRestore.ts`
- Test: `apps/desktop/src/lib/sessionRestore.test.ts`

- [ ] **Step 1.1: Add `flagged?` to `Session`**

In `apps/desktop/src/lib/workspaceTypes.ts`, add the `flagged` field after `status`:

```typescript
export type Session = {
  sessionId: string;
  kind: "agent" | "terminal";
  status: SessionStatus;
  flagged?: boolean;
  name?: string;
  epoch?: number;
  launchOptions?: LaunchOptions;
  // Injected on first launch only; intentionally NOT persisted to the restore blueprint.
  initialPrompt?: string;
};
```

- [ ] **Step 1.2: Add `flagged?` to `RestorableNode` leaf**

In `apps/desktop/src/lib/sessionRestore.ts`, update the `RestorableNode` union type:

```typescript
export type RestorableNode =
  | { type: "leaf"; kind: Session["kind"]; name?: string; flagged?: boolean; launchOptions?: import("@/lib/agents").LaunchOptions }
  | { type: "split"; direction: SplitDirection; sizes: number[]; children: RestorableNode[] };
```

- [ ] **Step 1.3: Preserve `flagged` in `nodeToBlueprint`**

In `apps/desktop/src/lib/sessionRestore.ts`, update `nodeToBlueprint`:

```typescript
function nodeToBlueprint(node: PaneNode): RestorableNode {
  if (node.type === "leaf") {
    return { type: "leaf", kind: node.session.kind, name: node.session.name, flagged: node.session.flagged, launchOptions: node.session.launchOptions };
  }
  return {
    type: "split",
    direction: node.direction,
    sizes: node.sizes,
    children: node.children.map(nodeToBlueprint),
  };
}
```

- [ ] **Step 1.4: Restore `flagged` in `blueprintToNode`**

In `apps/desktop/src/lib/sessionRestore.ts`, update `blueprintToNode`:

```typescript
function blueprintToNode(bp: RestorableNode): PaneNode {
  if (bp.type === "leaf") {
    return makeLeaf({ sessionId: crypto.randomUUID(), kind: bp.kind, status: "working", name: bp.name, flagged: bp.flagged, epoch: 0, launchOptions: bp.launchOptions });
  }
  const children = bp.children.map(blueprintToNode);
  return {
    id: crypto.randomUUID(),
    type: "split",
    direction: bp.direction,
    children,
    sizes: normalize(bp.sizes, children.length),
  };
}
```

- [ ] **Step 1.5: Write failing tests**

Add to `apps/desktop/src/lib/sessionRestore.test.ts` (inside the existing `describe` block, after the existing tests):

```typescript
it("round-trips a flagged session", () => {
  const flaggedLeaf: LeafNode = {
    id: "n-a", type: "leaf",
    session: { sessionId: "a", kind: "agent", status: "working", flagged: true },
  };
  const layout: WorkspaceLayout = { root: flaggedLeaf, activeSessionId: "a" };
  const { root } = rehydrate(toBlueprint(layout));
  expect((root as LeafNode).session.flagged).toBe(true);
});

it("does not set flagged on a session that was not flagged", () => {
  const unflaggedLeaf: LeafNode = {
    id: "n-a", type: "leaf",
    session: { sessionId: "a", kind: "agent", status: "working" },
  };
  const layout: WorkspaceLayout = { root: unflaggedLeaf, activeSessionId: "a" };
  const { root } = rehydrate(toBlueprint(layout));
  expect((root as LeafNode).session.flagged).toBeUndefined();
});
```

- [ ] **Step 1.6: Run the tests and verify they pass**

```
cd G:\projects\node\atelier-ai
pnpm --filter @atelier/desktop test -- --run sessionRestore
```

Expected output: all tests pass including the two new ones.

- [ ] **Step 1.7: Commit**

```
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/lib/sessionRestore.ts apps/desktop/src/lib/sessionRestore.test.ts
git commit -m "feat(session): add flagged field to Session type and blueprint persistence"
```

---

## Task 2: Add `flagSession` store action

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts`
- Test: `apps/desktop/src/store/workspaces.test.ts`

- [ ] **Step 2.1: Add `flagSession` to the `State` type**

In `apps/desktop/src/store/workspaces.ts`, add `flagSession` to the `State` type after `renameSession`:

```typescript
  renameSession: (workspaceId: string, sessionId: string, name: string) => void;
  resetSession: (workspaceId: string, sessionId: string) => void;
  flagSession: (workspaceId: string, sessionId: string, flagged: boolean) => void;
```

- [ ] **Step 2.2: Implement `flagSession`**

In `apps/desktop/src/store/workspaces.ts`, add the implementation inside `create<State>((set, get) => ({ ... }))`, after `renameSession`:

```typescript
  flagSession: (workspaceId, sessionId, flagged) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = replaceSession(layout.root, sessionId, (sess) => ({ ...sess, flagged: flagged || undefined }));
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },
```

Note: `flagged || undefined` stores `undefined` instead of `false` when clearing the flag, keeping the session object clean and matching how `name` is handled.

- [ ] **Step 2.3: Write failing tests**

In `apps/desktop/src/store/workspaces.test.ts`, add inside the existing session-management `describe` block (near the `renameSession` test):

```typescript
it("flagSession sets the flagged field on the session", () => {
  const id = seedActiveWorkspace();
  useWorkspaces.getState().addSession(id);
  const sid = leavesOf(id)[0].session.sessionId;
  useWorkspaces.getState().flagSession(id, sid, true);
  expect(findLeaf(layoutOf(id).root, sid)?.session.flagged).toBe(true);
});

it("flagSession clears the flagged field when passed false", () => {
  const id = seedActiveWorkspace();
  useWorkspaces.getState().addSession(id);
  const sid = leavesOf(id)[0].session.sessionId;
  useWorkspaces.getState().flagSession(id, sid, true);
  useWorkspaces.getState().flagSession(id, sid, false);
  expect(findLeaf(layoutOf(id).root, sid)?.session.flagged).toBeUndefined();
});
```

Also add inside the persistence `describe` block (near the `renameSession` persistence test):

```typescript
it("flagSession persists the blueprint with the flagged field", () => {
  const ws = makeWs({ id: "ws-1" });
  useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
  useWorkspaces.getState().open("ws-1");
  useWorkspaces.getState().addSession("ws-1");
  const sid = leavesOf("ws-1")[0].session.sessionId;
  mockSet.mockClear();

  useWorkspaces.getState().flagSession("ws-1", sid, true);

  expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
  const saved = setLastCallFor("saved-sessions");
  expect(saved["ws-1"].root.flagged).toBe(true);
});
```

- [ ] **Step 2.4: Run the tests and verify they pass**

```
cd G:\projects\node\atelier-ai
pnpm --filter @atelier/desktop test -- --run workspaces
```

Expected output: all tests pass including the three new ones.

- [ ] **Step 2.5: Commit**

```
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(store): add flagSession action"
```

---

## Task 3: Flag toggle button in `SessionPane` + wire in `App.tsx`

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx`
- Modify: `apps/desktop/src/App.tsx`
- Test: `apps/desktop/src/components/SessionPane.test.tsx`

- [ ] **Step 3.1: Add `onFlag` prop and `Bookmark` import to `SessionPane`**

In `apps/desktop/src/components/SessionPane.tsx`, update the import line for lucide-react icons:

```typescript
import { GripVertical, Download, X, RotateCcw, Maximize2, Minimize2, SplitSquareHorizontal, SplitSquareVertical, Bookmark, BookmarkCheck } from "lucide-react";
```

Add `onFlag` to the `Props` type after `onRename`:

```typescript
  onRename?: (name: string) => void;
  onFlag?: (flagged: boolean) => void;
  onEvent?: (event: SessionEvent) => void;
```

Add `onFlag` to the destructured props list in the `SessionPane` function signature (after `onRename`):

```typescript
  onRename,
  onFlag,
  onEvent,
```

- [ ] **Step 3.2: Add the flag button to the `SessionPane` header**

In `apps/desktop/src/components/SessionPane.tsx`, insert the flag button between the download button and the close button (after the `<Download>` button block, before the `<X>` button block):

```typescript
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onFlag?.(!session.flagged); }}
          className={cn(
            "rounded p-0.5 transition-colors hover:bg-muted/60",
            session.flagged
              ? "text-sky-400 hover:text-sky-300"
              : "text-muted-foreground/25 hover:text-foreground",
          )}
          tabIndex={-1}
          title={session.flagged ? "Clear follow-up flag" : "Flag for follow-up"}
        >
          {session.flagged ? <BookmarkCheck className="size-3" /> : <Bookmark className="size-3" />}
        </button>
```

- [ ] **Step 3.3: Wire `onFlag` in `App.tsx`**

In `apps/desktop/src/App.tsx`, subscribe to `flagSession` alongside `renameSession` and `resetSession`:

```typescript
  const renameSession = useWorkspaces((s) => s.renameSession);
  const resetSession = useWorkspaces((s) => s.resetSession);
  const flagSession = useWorkspaces((s) => s.flagSession);
```

Then add `onFlag` to the `<SessionPane>` JSX (after `onRename`):

```typescript
                                onRename={(name) => renameSession(wsId, session.sessionId, name)}
                                onFlag={(flagged) => flagSession(wsId, session.sessionId, flagged)}
```

- [ ] **Step 3.4: Write failing tests**

Add to `apps/desktop/src/components/SessionPane.test.tsx` (new `describe` block at the end):

```typescript
describe("SessionPane flag button", () => {
  it("renders a bookmark button", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(screen.getByTitle(/flag for follow-up/i)).toBeInTheDocument();
  });

  it("calls onFlag(true) when session is not flagged and button is clicked", () => {
    const onFlag = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ flagged: false })} onFlag={onFlag} />);
    fireEvent.click(screen.getByTitle(/flag for follow-up/i));
    expect(onFlag).toHaveBeenCalledWith(true);
  });

  it("calls onFlag(false) when session is flagged and button is clicked", () => {
    const onFlag = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ flagged: true })} onFlag={onFlag} />);
    fireEvent.click(screen.getByTitle(/clear follow-up flag/i));
    expect(onFlag).toHaveBeenCalledWith(false);
  });

  it("shows the filled bookmark when session is flagged", () => {
    render(<SessionPane {...baseProps} session={makeSession({ flagged: true })} />);
    expect(screen.getByTitle(/clear follow-up flag/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 3.5: Run the tests and verify they pass**

```
cd G:\projects\node\atelier-ai
pnpm --filter @atelier/desktop test -- --run SessionPane
```

Expected output: all tests pass including the four new ones.

- [ ] **Step 3.6: Commit**

```
git add apps/desktop/src/components/SessionPane.tsx apps/desktop/src/App.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat(ui): add flag-for-follow-up toggle button to session pane header"
```

---

## Task 4: Flag indicator in `WorkspaceRow` + Sidebar wiring

**Files:**
- Modify: `apps/desktop/src/components/molecules/WorkspaceRow.tsx`
- Modify: `apps/desktop/src/components/Sidebar.tsx`
- Test: `apps/desktop/src/components/molecules/WorkspaceRow.test.tsx`

- [ ] **Step 4.1: Add `hasFlagged` prop to `WorkspaceRow`**

In `apps/desktop/src/components/molecules/WorkspaceRow.tsx`, add `Bookmark` to the lucide-react import:

```typescript
import { Check, X, Server, Bookmark } from "lucide-react";
```

Add `hasFlagged` to `RowProps`:

```typescript
export type RowProps = {
  workspace: Workspace;
  active: boolean;
  sessionCount: number;
  status: SessionStatus;
  hasFlagged?: boolean;
  style?: React.CSSProperties;
  onOpen: () => void;
};
```

Add `hasFlagged` to the destructured props in the function signature:

```typescript
export function WorkspaceRow({ workspace, active, sessionCount, status, hasFlagged, style, onOpen }: RowProps) {
```

- [ ] **Step 4.2: Render the flag indicator in the workspace row**

In `apps/desktop/src/components/molecules/WorkspaceRow.tsx`, add the flag indicator after the blocked badge and before the session count badge (after the `{status === "blocked" && ...}` block):

```typescript
            {hasFlagged && (
              <span title="Flagged for follow-up">
                <Bookmark className="size-2.5 text-sky-400" />
              </span>
            )}
```

- [ ] **Step 4.3: Pass `hasFlagged` from `Sidebar`**

In `apps/desktop/src/components/Sidebar.tsx`, update the `WorkspaceRow` render in the expanded list (around line 172-185). The `sessions` variable already exists; add the `hasFlagged` computation:

```typescript
            {visibleWorkspaces.map((ws, i) => {
              const sessions = collectLeaves(layouts[ws.id]?.root ?? null).map((l) => l.session);
              const status = aggregateStatus(sessions);
              const hasFlagged = sessions.some((s) => s.flagged);
              return (
                <WorkspaceRow
                  key={ws.id}
                  workspace={ws}
                  active={ws.id === activeId}
                  sessionCount={sessions.length}
                  status={status}
                  hasFlagged={hasFlagged}
                  style={{ animationDelay: `${i * 30}ms` }}
                  onOpen={() => openWorkspace(ws.id)}
                />
              );
            })}
```

- [ ] **Step 4.4: Write failing tests**

In `apps/desktop/src/components/molecules/WorkspaceRow.test.tsx`, add a new `describe` block at the end of the file:

```typescript
describe("WorkspaceRow flag indicator", () => {
  it("shows a bookmark icon when hasFlagged is true", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} hasFlagged={true} />);
    expect(screen.getByTitle("Flagged for follow-up")).toBeInTheDocument();
  });

  it("does not show a bookmark icon when hasFlagged is false", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} hasFlagged={false} />);
    expect(screen.queryByTitle("Flagged for follow-up")).not.toBeInTheDocument();
  });

  it("does not show a bookmark icon when hasFlagged is omitted", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} />);
    expect(screen.queryByTitle("Flagged for follow-up")).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 4.5: Run the tests and verify they pass**

```
cd G:\projects\node\atelier-ai
pnpm --filter @atelier/desktop test -- --run WorkspaceRow
```

Expected output: all tests pass including the three new ones.

- [ ] **Step 4.6: Run the full test suite**

```
cd G:\projects\node\atelier-ai
pnpm -r typecheck && pnpm --filter @atelier/desktop test -- --run
```

Expected output: no type errors, all tests pass.

- [ ] **Step 4.7: Commit**

```
git add apps/desktop/src/components/molecules/WorkspaceRow.tsx apps/desktop/src/components/Sidebar.tsx apps/desktop/src/components/molecules/WorkspaceRow.test.tsx
git commit -m "feat(ui): show follow-up flag indicator on workspace row in sidebar"
```

---

## Acceptance criteria checklist (from issue #18)

- [ ] A user can manually mark a session as needs-follow-up (bookmark button in session header, idle ↔ flagged toggle)
- [ ] The flag can be cleared (clicking again when flagged calls `onFlag(false)`)
- [ ] The flag is shown in the Sidebar distinctly from automatic states (sky-blue bookmark icon on workspace row)
- [ ] The flag persists and survives focus changes until cleared (stored in blueprint via `RestorableNode.flagged`)
- [ ] Flag logic is unit-tested (sessionRestore, store, SessionPane, WorkspaceRow all have new tests)
