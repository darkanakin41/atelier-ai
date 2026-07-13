# File Viewer Session Pane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clicking a file in the Files tab opens it in a real pane-tree `SessionPane` (like agent/terminal/script panes) instead of squeezing an inline `CodeViewer` into the sidebar.

**Architecture:** Add `"file"` to the `Session.kind` union with a `filePath` field. A new `openFile` store action reuses a single existing file-kind pane (updating its path) or splits a new one off the workspace root. `SessionPane` renders `CodeViewer` instead of `Terminal` for this kind; `WorkspacePanel`'s Files tab drops its inline split-view entirely.

**Tech Stack:** React 19 + TypeScript, Zustand, Vitest + Testing Library.

## Global Constraints

- File panes are ephemeral: pruned from the restore blueprint on save, never relaunched on app restart.
- Only one file pane exists per workspace at a time; opening another file swaps its content and focuses it (never duplicates).
- No PTY/Terminal is ever mounted for a file pane.
- Follow this repo's testing conventions: colocated `<module>.test.ts(x)`, `vi.hoisted` for values referenced inside `vi.mock` factories.

---

### Task 1: `CodeViewer` gains a `hideHeader` prop

**Files:**
- Modify: `apps/desktop/src/components/organisms/CodeViewer.tsx`
- Test: `apps/desktop/src/components/organisms/CodeViewer.test.tsx`

**Interfaces:**
- Consumes: nothing new.
- Produces: `CodeViewer` props gain `hideHeader?: boolean` (default `false`); `onClose` becomes optional (`onClose?: () => void`), read only when the header renders.

- [ ] **Step 1: Write the failing tests**

Add to `CodeViewer.test.tsx` (inside the existing `describe("CodeViewer", ...)` block, after the `"calls onClose when the close button is clicked"` test):

```tsx
  it("hides the header row when hideHeader is true", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="bar.ts" hideHeader onClose={undefined} />);
    await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());
    expect(screen.queryByText("bar.ts")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Close")).not.toBeInTheDocument();
  });

  it("shows the header row when hideHeader is omitted", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="bar.ts" />);
    await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());
    expect(screen.getByText("bar.ts")).toBeInTheDocument();
    expect(screen.getByTitle("Close")).toBeInTheDocument();
  });
```

- [ ] **Step 2: Run tests to verify the first one fails**

Run: `pnpm --filter @atelier/desktop test -- CodeViewer.test.tsx`
Expected: FAIL — `hideHeader` prop is unknown to the current implementation, the header renders regardless, so `queryByText("bar.ts")` finds it.

- [ ] **Step 3: Implement `hideHeader`**

In `apps/desktop/src/components/organisms/CodeViewer.tsx`, update the `Props` type and component signature:

```tsx
type Props = {
  filename: string;
  path: string;
  remoteHost?: string;
  hideHeader?: boolean;
  onClose?: () => void;
};

export function CodeViewer({ filename, path, remoteHost, hideHeader, onClose }: Props) {
```

Wrap the existing header `<div className="flex shrink-0 items-center gap-1.5 border-b border-border px-2 py-1.5">...</div>` block in a conditional:

```tsx
      {!hideHeader && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-2 py-1.5">
          <span
            className="min-w-0 flex-1 truncate font-mono text-[9px] text-muted-foreground/60"
            title={path}
          >
            {filename}
          </span>
          <button
            type="button"
            onClick={onClose}
            title="Close"
            className="shrink-0 rounded p-0.5 text-muted-foreground/40 transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <X className="size-2.5" />
          </button>
        </div>
      )}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- CodeViewer.test.tsx`
Expected: PASS (all tests, including the two new ones).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/CodeViewer.tsx apps/desktop/src/components/organisms/CodeViewer.test.tsx
git commit -m "feat(desktop): add hideHeader prop to CodeViewer"
```

---

### Task 2: `"file"` session kind, `openFile` store action, ephemeral persistence

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts`
- Modify: `apps/desktop/src/lib/sessionStatus.ts`
- Modify: `apps/desktop/src/store/workspaces.ts`
- Test: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Consumes: `collectLeaves`, `replaceSession`, `appendRootSplit`, `pruneKind` (all already exported from `@/lib/paneTree`); `sessionCountOf`, `persistCache`, `persistSessions`, `schedulePersist`, `makeSession` (private to `workspaces.ts`).
- Produces:
  - `Session.kind` includes `"file"`; `Session.filePath?: string`.
  - `SessionKind` (sessionStatus.ts) includes `"file"`.
  - `useWorkspaces.getState().openFile(workspaceId: string, file: { name: string; path: string }): void`.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/store/workspaces.test.ts`, after the `runScript` describe block (i.e. right after the test ending at line 956, `"runScript schedules persistence..."`):

```ts
  describe("openFile", () => {
    it("creates a file-kind leaf carrying the path and name", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" });
      const leaf = leavesOf(id)[0];
      expect(leaf.session.kind).toBe("file");
      expect(leaf.session.name).toBe("App.tsx");
      expect(leaf.session.filePath).toBe("/repo/src/App.tsx");
      expect(leaf.session.status).toBe("idle");
    });

    it("splits the whole root, not the focused leaf", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id); // seed an existing agent pane, focused
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" });
      expect(layoutOf(id).root?.type).toBe("split");
      const leaves = leavesOf(id);
      expect(leaves).toHaveLength(2);
      expect(leaves.some((l) => l.session.kind === "agent")).toBe(true);
      expect(leaves.some((l) => l.session.kind === "file")).toBe(true);
      expect(layoutOf(id).activeSessionId).toBe(leaves.find((l) => l.session.kind === "file")?.session.sessionId);
    });

    it("reuses the existing file pane and swaps its path instead of duplicating", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" });
      const fileSessionId = leavesOf(id)[0].session.sessionId;
      useWorkspaces.getState().addSession(id); // steal focus onto a different pane

      useWorkspaces.getState().openFile(id, { name: "utils.ts", path: "/repo/src/lib/utils.ts" });

      expect(leavesOf(id)).toHaveLength(2); // no new pane created
      const fileLeaf = leavesOf(id).find((l) => l.session.kind === "file")!;
      expect(fileLeaf.session.sessionId).toBe(fileSessionId);
      expect(fileLeaf.session.name).toBe("utils.ts");
      expect(fileLeaf.session.filePath).toBe("/repo/src/lib/utils.ts");
      expect(layoutOf(id).activeSessionId).toBe(fileSessionId);
    });

    it("is a no-op for a workspace absent from layouts", () => {
      seedActiveWorkspace();
      const layoutsBefore = useWorkspaces.getState().layouts;
      const workspacesBefore = useWorkspaces.getState().workspaces;

      expect(() =>
        useWorkspaces.getState().openFile("nonexistent-workspace-id", { name: "a.ts", path: "/a.ts" }),
      ).not.toThrow();

      expect(useWorkspaces.getState().layouts).toBe(layoutsBefore);
      expect(useWorkspaces.getState().workspaces).toBe(workspacesBefore);
    });

    it("schedules persistence when reusing the existing pane", () => {
      vi.useFakeTimers();
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" });
      useWorkspaces.getState().addSession(id); // steal focus onto a different pane
      mockSet.mockClear();

      useWorkspaces.getState().openFile(id, { name: "utils.ts", path: "/repo/src/lib/utils.ts" });
      expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);

      vi.advanceTimersByTime(900);
      expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
      vi.useRealTimers();
    });
  });
```

Also add a persistence-pruning test to the existing `describe("persist side effects", ...)` block, immediately after the `"persistSessions drops script leaves from the saved blueprint"` test (around line 1436) — this block already defines `makeWs`, `setLastCallFor`, and the exact `mockSet`-assertion pattern used by its `watch`/`script` siblings; mirror it exactly:

```ts
  it("persistSessions drops file leaves from the saved blueprint", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().openFile("ws-1", { name: "App.tsx", path: "/repo/src/App.tsx" });

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root).toBeNull();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts -t openFile`
Expected: FAIL — `openFile` is not a function on the store.

- [ ] **Step 3: Add `"file"` to the type unions**

In `apps/desktop/src/lib/workspaceTypes.ts`, update the `Session` type:

```ts
export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "watch" | "script" | "file";
  status: SessionStatus;
  flagged?: boolean;
  unread?: boolean;
  name?: string;
  epoch?: number;
  launchOptions?: LaunchOptions;
  initialPrompt?: string;
  watchSessionId?: string;
  scriptCommand?: string;
  scriptArgs?: string[];
  scriptCwd?: string;
  // Absolute path to the file being viewed; only set when kind === "file".
  filePath?: string;
  claudeSessionId?: string;
  claudeSessionStarted?: boolean;
  liveCwd?: string;
  shellReady?: boolean;
};
```

In `apps/desktop/src/lib/sessionStatus.ts`, update the `SessionKind` union:

```ts
export type SessionKind = "agent" | "terminal" | "watch" | "script" | "file";
```

- [ ] **Step 4: Update `makeSession` to default `"file"` sessions to `idle` status**

In `apps/desktop/src/store/workspaces.ts`, modify `makeSession` (around line 80):

```ts
function makeSession(
  kind: Session["kind"] = "agent",
  launchOptions?: LaunchOptions,
  initialPrompt?: string,
): Session {
  return {
    sessionId: crypto.randomUUID(),
    kind,
    status: kind === "file" ? "idle" : "working",
    launchOptions,
    initialPrompt,
    claudeSessionId: kind === "agent" ? crypto.randomUUID() : undefined,
  };
}
```

- [ ] **Step 5: Add the `openFile` action**

In `apps/desktop/src/store/workspaces.ts`, add to the `State` type's action list (near `runScript`, around line 132):

```ts
  openFile: (workspaceId: string, file: { name: string; path: string }) => void;
```

Add the implementation right after the `runScript` action (after line 754, the closing `},` of `runScript`):

```ts
  openFile: (workspaceId, file) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    let focusedExisting = false;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const existing = collectLeaves(layout.root).find((l) => l.session.kind === "file");
      if (existing) {
        focusedExisting = true;
        const root = replaceSession(layout.root!, existing.session.sessionId, (sess) => ({
          ...sess,
          name: file.name,
          filePath: file.path,
        }));
        return {
          layouts: { ...s.layouts, [workspaceId]: { root, activeSessionId: existing.session.sessionId } },
        };
      }
      const session: Session = { ...makeSession("file"), name: file.name, filePath: file.path };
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
```

- [ ] **Step 6: Prune `"file"` leaves before persisting the restore blueprint**

In `apps/desktop/src/store/workspaces.ts`, update the `persistSessions` pruning line (around line 199):

```ts
    const root = pruneKind(pruneKind(pruneKind(layout.root, "watch"), "script"), "file");
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts`
Expected: PASS (all tests, including the new `openFile` and pruning tests).

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/lib/sessionStatus.ts apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(desktop): add file-kind session and openFile store action"
```

---

### Task 3: `App.tsx` resolves an empty command for `"file"` sessions

**Files:**
- Modify: `apps/desktop/src/App.tsx`
- Test: `apps/desktop/src/App.test.tsx`

**Interfaces:**
- Consumes: `Session.kind === "file"` (Task 2).
- Produces: nothing new — this only affects the internal `cmd` resolution feeding `SessionPane`'s `command`/`args`/`cwd` props.

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/App.test.tsx`, right after the `describe("script session cmd resolution", ...)` block (after line 1277):

```tsx
describe("file session cmd resolution", () => {
  it("resolves an empty command for a file-kind session, same shape as watch", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = {
      [WORKBENCH.id]: {
        activeSessionId: "s1",
        root: {
          id: "r",
          type: "leaf" as const,
          session: {
            sessionId: "s1",
            kind: "file" as const,
            status: "idle",
            name: "App.tsx",
            filePath: "/repo/src/App.tsx",
          },
        },
      },
    };
    renderApp();
    expect(paneApi.commandById["s1"]).toBe("");
    expect(paneApi.argsById["s1"]).toEqual([]);
    expect(paneApi.cwdById["s1"]).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- App.test.tsx -t "file session cmd resolution"`
Expected: FAIL — the current `cmd` ternary falls through to `buildCommand(...)` for any kind other than `terminal`/`watch`/`script`, producing a Claude Code launch command instead of an empty one.

- [ ] **Step 3: Add the `"file"` branch**

In `apps/desktop/src/App.tsx`, update the `cmd` ternary (around line 630-641):

```tsx
                            const cmd =
                              session.kind === "terminal"
                                ? buildTerminalCommand(ws.folder, ws.remoteHost)
                                : session.kind === "watch"
                                  ? { command: "", args: [] as string[], cwd: undefined }
                                  : session.kind === "script"
                                    ? { command: session.scriptCommand ?? "", args: session.scriptArgs ?? [], cwd: session.scriptCwd }
                                    : session.kind === "file"
                                      ? { command: "", args: [] as string[], cwd: undefined }
                                      : buildCommand(
                                          ws.agentId, ws.folder, ws.remoteHost, remoteStatus,
                                          session.launchOptions, session.initialPrompt,
                                          resolveClaudeSessionArg(session),
                                        );
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- App.test.tsx -t "file session cmd resolution"`
Expected: PASS

- [ ] **Step 5: Run the full App test suite to check for regressions**

Run: `pnpm --filter @atelier/desktop test -- App.test.tsx`
Expected: PASS (all tests)

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/App.tsx apps/desktop/src/App.test.tsx
git commit -m "feat(desktop): resolve empty command for file-kind session panes"
```

---

### Task 4: `SessionPane` renders `CodeViewer` for `"file"` sessions

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx`
- Test: `apps/desktop/src/components/SessionPane.test.tsx`

**Interfaces:**
- Consumes: `CodeViewer` (Task 1, with `hideHeader`); `Session.kind === "file"` and `Session.filePath` (Task 2).
- Produces: nothing new externally — `SessionPane`'s own props are unchanged; only its internal render branches on `session.kind`.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/components/SessionPane.test.tsx`. First, add a mock for `CodeViewer` near the top, alongside the existing `vi.mock("@/components/Terminal", ...)` (around line 31):

```ts
vi.mock("@/components/organisms/CodeViewer", () => ({ CodeViewer: vi.fn(() => null) }));
```

And import it alongside the `Terminal` import (around line 4):

```ts
import { CodeViewer } from "@/components/organisms/CodeViewer";
```

Then add a new describe block, right after `describe("SessionPane script kind", ...)` (after line 383):

```tsx
describe("SessionPane file kind", () => {
  it("renders CodeViewer instead of Terminal for a file-kind session", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ kind: "file", name: "App.tsx", filePath: "/repo/src/App.tsx" })}
      />,
    );
    expect(CodeViewer).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "App.tsx", path: "/repo/src/App.tsx", hideHeader: true }),
      undefined,
    );
    expect(Terminal).not.toHaveBeenCalled();
  });

  it("uses session.name as the label, same as other kinds", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "file", name: "App.tsx" })} />);
    expect(screen.getByText("App.tsx")).toBeInTheDocument();
  });

  it("hides the Reset and Export buttons for a file-kind session", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "file", name: "App.tsx" })} />);
    expect(screen.queryByTitle("Reset session")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Export transcript")).not.toBeInTheDocument();
  });

  it("still shows Reset and Export buttons for non-file kinds", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "agent" })} />);
    expect(screen.getByTitle("Reset session")).toBeInTheDocument();
    expect(screen.getByTitle("Export transcript")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- SessionPane.test.tsx -t "file kind"`
Expected: FAIL — `CodeViewer` is never rendered/called yet, and Reset/Export buttons always render.

- [ ] **Step 3: Implement the `"file"` render branch**

In `apps/desktop/src/components/SessionPane.tsx`:

1. Add the import (near the `Terminal` import, around line 9):

```tsx
import { CodeViewer } from "@/components/organisms/CodeViewer";
```

2. Update the `defaultLabel` computation (around line 147-154) to add a `"file"` case:

```tsx
  const defaultLabel =
    session.kind === "terminal"
      ? "SHELL"
      : session.kind === "watch"
        ? "WATCH"
        : session.kind === "script"
          ? "TOOL"
          : session.kind === "file"
            ? "FILE"
            : `#${String(index + 1).padStart(2, "0")}`;
```

3. Gate the Reset button (around lines 282-290) and Export button (around lines 301-309, the one with `title="Export transcript"`) behind `session.kind !== "file"`:

```tsx
        {session.kind !== "file" && (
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

```tsx
        {session.kind !== "file" && (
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

4. Replace the unconditional `Terminal` render block (around lines 355-382) with a kind-branch:

```tsx
      {/* Terminal / file viewer */}
      <div className="min-h-0 flex-1 bg-[#050811] p-0.5">
        {session.kind === "file" ? (
          <CodeViewer
            filename={session.name ?? ""}
            path={session.filePath ?? ""}
            remoteHost={remoteHost}
            hideHeader
          />
        ) : (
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
        )}
      </div>
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- SessionPane.test.tsx`
Expected: PASS (all tests, including the four new ones)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat(desktop): render CodeViewer for file-kind session panes"
```

---

### Task 5: `WorkspacePanel` Files tab opens files via `openFile`, drops the inline split view

**Files:**
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx`
- Test: `apps/desktop/src/components/WorkspacePanel.test.tsx`

**Interfaces:**
- Consumes: `useWorkspaces.getState().openFile` (Task 2); `useWorkspaces((s) => s.layouts)` selector to derive the currently-open file path.
- Produces: nothing new externally — `WorkspacePanel`'s own props are unchanged.

- [ ] **Step 1: Write the failing tests**

In `apps/desktop/src/components/WorkspacePanel.test.tsx`:

1. Update the hoisted mock state (around line 8-20) to add an `openFile` mock and a mutable layouts ref:

```ts
const {
  mockWorkspaces,
  mockPreviewDetections,
  mockOpenPreview,
  mockClosePreview,
  mockOpenFile,
  mockLayouts,
  mockInvoke,
} = vi.hoisted(() => ({
  mockWorkspaces: { current: [] as { id: string; preview?: { url: string } }[] },
  mockPreviewDetections: { current: {} as Record<string, string> },
  mockOpenPreview: vi.fn(),
  mockClosePreview: vi.fn(),
  mockOpenFile: vi.fn(),
  mockLayouts: { current: {} as Record<string, { root: unknown }> },
  mockInvoke: vi.fn().mockResolvedValue(null),
}));
```

2. Update the `@/store/workspaces` mock (around line 35-43) to expose them. `WorkspacePanel` already calls `openPreview`/`closePreview` via plain selectors (`const openPreview = useWorkspaces((s) => s.openPreview);`) rather than `.getState()` — `openFile` is wired the same way, so the mock only needs the extra fields on the existing selector object:

```ts
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: unknown) => unknown) =>
    sel({
      workspaces: mockWorkspaces.current,
      previewDetections: mockPreviewDetections.current,
      openPreview: mockOpenPreview,
      closePreview: mockClosePreview,
      layouts: mockLayouts.current,
      openFile: mockOpenFile,
    }),
}));
```

3. Replace the trivial `FileExplorer` mock (around line 64-66) with one that captures its props so the test can invoke `onFileSelect`:

```ts
const { capturedFileExplorerProps } = vi.hoisted(() => ({
  capturedFileExplorerProps: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/components/organisms/FileExplorer", () => ({
  FileExplorer: (props: Record<string, unknown>) => {
    capturedFileExplorerProps.current = props;
    return <div data-testid="file-explorer" />;
  },
}));
```

4. Remove the now-unused `CodeViewer` mock (lines 68-70) — the inline `CodeViewer` usage in `WorkspacePanel` is being deleted in this task.

5. Add a new describe block at the end of the file:

```tsx
describe("WorkspacePanel Files tab file open", () => {
  beforeEach(() => {
    mockOpenFile.mockClear();
    mockLayouts.current = {};
  });

  it("calls openFile on the workspaces store when a file is selected", () => {
    renderPanel();
    fireEvent.click(screen.getByText("files"));
    const onFileSelect = capturedFileExplorerProps.current?.onFileSelect as
      | ((file: { name: string; path: string }) => void)
      | undefined;
    onFileSelect?.({ name: "App.tsx", path: "/repo/src/App.tsx" });
    expect(mockOpenFile).toHaveBeenCalledWith("ws-1", { name: "App.tsx", path: "/repo/src/App.tsx" });
  });

  it("does not render an inline CodeViewer beside the file tree", () => {
    renderPanel();
    fireEvent.click(screen.getByText("files"));
    expect(screen.queryByTestId("code-viewer")).not.toBeInTheDocument();
  });
});
```

The tab bar renders `TABS = ["tools", "files", "skills"]` verbatim as button text (the `uppercase` class is presentational CSS only — the DOM text content stays lowercase), so `screen.getByText("files")` is the correct query.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- WorkspacePanel.test.tsx -t "Files tab file open"`
Expected: FAIL — `onFileSelect` currently sets local `selectedFile` state and never calls a store action.

- [ ] **Step 3: Update `WorkspacePanel.tsx`**

In `apps/desktop/src/components/WorkspacePanel.tsx`:

1. Remove the `CodeViewer` import (line 12) and the `selectedFile` state (line 50: `const [selectedFile, setSelectedFile] = useState<{ name: string; path: string } | null>(null);`).

2. Remove `setSelectedFile(null);` from the workspace-change reset effect (around line 107).

3. Add a selector deriving the currently-open file path from the live pane tree, near the other `useWorkspaces` selectors (around line 66-69):

```tsx
  const openFilePath = useWorkspaces((s) => {
    const root = s.layouts[workspaceId]?.root;
    if (!root) return undefined;
    const leaves = collectLeaves(root);
    return leaves.find((l) => l.session.kind === "file")?.session.filePath;
  });
```

Add the `collectLeaves` import at the top (alongside the other `@/lib` imports):

```tsx
import { collectLeaves } from "@/lib/paneTree";
```

Add an `openFile` selector alongside the existing `openPreview`/`closePreview` ones:

```tsx
  const openFile = useWorkspaces((s) => s.openFile);
```

4. Replace the Files-tab render block (around lines 355-384):

```tsx
      {/* Files tab — kept mounted so navigation state survives tab switches */}
      <div className={cn("flex min-h-0 flex-1 overflow-hidden", activeTab !== "files" && "hidden")}>
        <ErrorBoundary label="Explorer error">
          <FileExplorer
            key={`${folder}:${remoteHost ?? ""}`}
            folder={folder}
            remoteHost={remoteHost}
            currentPath={filesCurrentPath}
            onNavigate={setFilesCurrentPath}
            onFileSelect={(f) => {
              openFile(workspaceId, f);
              addRecentFile(workspaceId, f);
            }}
            selectedPath={openFilePath}
            gitStatus={gitStatus}
            recentFiles={recentFiles}
          />
        </ErrorBoundary>
      </div>
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- WorkspacePanel.test.tsx`
Expected: PASS (all tests)

- [ ] **Step 5: Run the full desktop test suite and typecheck**

Run: `pnpm -r typecheck && pnpm -r test`
Expected: PASS — no leftover references to `selectedFile`/inline `CodeViewer` usage anywhere, no type errors from the new `"file"` kind.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/components/WorkspacePanel.tsx apps/desktop/src/components/WorkspacePanel.test.tsx
git commit -m "feat(desktop): open Files-tab selections as real session panes"
```

---

## Self-Review Notes

- **Spec coverage:** data model (Task 2), pane placement + dedupe (Task 2), wiring in `App.tsx`/`SessionPane`/`WorkspacePanel` (Tasks 3-5), persistence pruning (Task 2 step 6), `CodeViewer.hideHeader` (Task 1) — all sections of the design doc are covered.
- **Type consistency:** `openFile(workspaceId: string, file: { name: string; path: string })` is the same signature used consistently across Task 2's store action, Task 5's `FileExplorer.onFileSelect` wiring, and their respective tests.
- **Out of scope confirmed:** no changes to `FileExplorer`'s navigation/listing logic, no multi-file tabs, no remote-viewing changes — matches the design doc's explicit exclusions.
