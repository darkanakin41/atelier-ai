# Resume Claude Code Conversation on App Restart — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a workspace's agent panes are restored after an app restart, relaunch `claude` with `--resume <id>` against the same Claude Code conversation instead of starting fresh, while a genuinely new session still uses `--session-id <id>` on first launch.

**Architecture:** Give every agent-kind `Session` a stable `claudeSessionId` (separate from Atelier's own `sessionId`, which churns on every blueprint rehydrate) plus a `claudeSessionStarted` flag. `buildCommand` appends `--session-id <id>` (first launch) or `--resume <id>` (subsequent launches) to the `claude` invocation. The restore blueprint (`sessionRestore.ts`) already round-trips leaf fields like `flagged`/`launchOptions` through app restart — `claudeSessionId`/`claudeSessionStarted` piggyback on that exact same mechanism, carried through verbatim (not regenerated) on rehydrate.

**Tech Stack:** React 19 + TypeScript, Zustand store (`apps/desktop/src/store/workspaces.ts`), Vitest + Testing Library.

## Global Constraints

- Only `kind === "agent"` sessions get a `claudeSessionId` — terminal/watch panes have no Claude conversation concept.
- `claudeSessionId`/`claudeSessionStarted` are part of the persisted restore blueprint (same tier as `flagged`), so any store action that changes them must trigger `persistSessions`, following the existing `flagSession` pattern.
- Closing a pane already removes its leaf from the tree (`closeSession` → `removeLeaf`) — no special-casing needed to satisfy "don't resume a closed pane."
- `resetSession` must rotate `claudeSessionId` to a fresh UUID and clear `claudeSessionStarted`, matching its existing epoch-bump semantics ("reset" = brand-new conversation).
- Follow existing conventions: `undefined` (not `false`) for an unset boolean field, to keep persisted blueprints clean (see the `flagged` field's own comment in `workspaceTypes.ts`).

---

### Task 1: `buildCommand` accepts a `claudeSession` resume/session-id argument

**Files:**
- Modify: `apps/desktop/src/lib/agents.ts:65-105` (the `buildCommand` function)
- Test: `apps/desktop/src/lib/agents.test.ts`

**Interfaces:**
- Produces: `buildCommand(agentId, folder, remoteHost?, statusPath?, launch?, initialPrompt?, claudeSession?: { id: string; resume: boolean })` — new optional 7th parameter. When present, appends `--session-id <id>` (if `resume` is `false`) or `--resume <id>` (if `resume` is `true`) to the claude invocation, on both the local and remote (ssh) code paths.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/lib/agents.test.ts`, inside a new `describe("buildCommand claudeSession", ...)` block placed after the existing `describe("buildCommand initial prompt", ...)` block:

```typescript
describe("buildCommand claudeSession", () => {
  it("adds no session flag when claudeSession is not provided", () => {
    const result = buildCommand("claude", "/p");
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", "claude"]);
  });

  it("adds --session-id on first launch (resume: false)", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, undefined, undefined, {
      id: "11111111-1111-1111-1111-111111111111",
      resume: false,
    });
    expect(result.args[3]).toBe("claude --session-id 11111111-1111-1111-1111-111111111111");
  });

  it("adds --resume when relaunching an already-started session", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, undefined, undefined, {
      id: "11111111-1111-1111-1111-111111111111",
      resume: true,
    });
    expect(result.args[3]).toBe("claude --resume 11111111-1111-1111-1111-111111111111");
  });

  it("combines the session flag with launch options and an initial prompt", () => {
    const result = buildCommand(
      "claude", "/p", undefined, undefined, { model: "sonnet" }, "do it",
      { id: "22222222-2222-2222-2222-222222222222", resume: true },
    );
    expect(result.args[3]).toBe('claude --resume 22222222-2222-2222-2222-222222222222 --model sonnet "do it"');
  });

  it("adds --resume on the remote (ssh) path", () => {
    const result = buildCommand("claude", "/home/user/project", "myserver", undefined, undefined, undefined, {
      id: "33333333-3333-3333-3333-333333333333",
      resume: true,
    });
    expect(decodeRemoteScript(result.args[5])).toContain(
      "claude --resume 33333333-3333-3333-3333-333333333333",
    );
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- agents.test.ts`
Expected: FAIL — the new tests fail because `buildCommand` ignores the 7th argument and never emits `--session-id`/`--resume`.

- [ ] **Step 3: Implement `buildCommand`**

In `apps/desktop/src/lib/agents.ts`, add a helper right after `buildLaunchArgs` (around line 45) and thread a new parameter through `buildCommand`:

```typescript
// The Claude Code session UUID for this pane. `resume: false` means this is
// the session's first-ever launch (assign the id); `resume: true` means the
// pane was already launched once before (resume that conversation).
function buildSessionArgs(claudeSession?: { id: string; resume: boolean }): string[] {
  if (!claudeSession) return [];
  return claudeSession.resume ? ["--resume", claudeSession.id] : ["--session-id", claudeSession.id];
}
```

Update the `buildCommand` signature and body:

```typescript
export function buildCommand(
  agentId: AgentId,
  folder: string,
  remoteHost?: string,
  statusPath?: string,
  launch?: LaunchOptions,
  initialPrompt?: string,
  claudeSession?: { id: string; resume: boolean },
): CommandSpec {
  const agent = AGENTS[agentId];
  const agentCmd = agent.args[agent.args.length - 1];
  const prompt = initialPrompt?.trim();

  if (remoteHost) {
    const prefix = statusPath
      ? `export ATELIER_STATUS_FILE=${statusPath}; mkdir -p "$(dirname "$ATELIER_STATUS_FILE")"; `
      : "";
    const remoteArgs = [...buildSessionArgs(claudeSession), ...buildLaunchArgs(launch, true)];
    const promptSuffix = prompt ? ` '${escapeSingleQuotes(flatten(prompt))}'` : "";
    const remoteLine = `${agentCmd}${remoteArgs.length ? ` ${remoteArgs.join(" ")}` : ""}${promptSuffix}`;
    return {
      command: "ssh",
      args: ["-t", "-o", "ConnectTimeout=30", "--", remoteHost, remoteBashScript(`${prefix}cd '${escapeSingleQuotes(folder)}' && ${remoteLine}`, true)],
      cwd: undefined,
    };
  }
  const launchArgs = [...buildSessionArgs(claudeSession), ...buildLaunchArgs(launch)];
  const promptSuffix = prompt ? ` "${quotePwsh(flatten(prompt))}"` : "";
  const claudeLine = `${agentCmd}${launchArgs.length ? ` ${launchArgs.join(" ")}` : ""}${promptSuffix}`;
  const args = launchArgs.length || prompt ? [...agent.args.slice(0, -1), claudeLine] : agent.args;
  return { command: agent.command, args, cwd: folder };
}
```

This is the only change to `buildCommand` — everything else (quoting, remote script wrapping) is unchanged; `claudeSession`'s UUID never needs escaping since it only contains hex digits and hyphens.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- agents.test.ts`
Expected: PASS — all `buildCommand` tests, including the new `claudeSession` ones, pass.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/agents.ts apps/desktop/src/lib/agents.test.ts
git commit -m "feat(desktop): buildCommand supports --session-id/--resume for Claude sessions"
```

---

### Task 2: `Session` and the restore blueprint carry `claudeSessionId`/`claudeSessionStarted`

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts:4-17` (the `Session` type)
- Modify: `apps/desktop/src/lib/sessionRestore.ts:8-10, 26-36, 46-58` (`RestorableNode`, `nodeToBlueprint`, `blueprintToNode`)
- Test: `apps/desktop/src/lib/sessionRestore.test.ts`

**Interfaces:**
- Consumes: `Session` type from `workspaceTypes.ts` (existing).
- Produces: `Session.claudeSessionId?: string`, `Session.claudeSessionStarted?: boolean`. `RestorableNode`'s leaf variant carries the same two fields. `blueprintToNode` copies them through unchanged (does not mint a new `claudeSessionId`, unlike `sessionId` which is always regenerated).

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/lib/sessionRestore.test.ts`, after the existing `"round-trips launchOptions..."` test:

```typescript
it("round-trips claudeSessionId/claudeSessionStarted through blueprint + rehydrate, unchanged", () => {
  const layout = {
    root: makeLeaf({
      sessionId: "s1", kind: "agent", status: "working",
      claudeSessionId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      claudeSessionStarted: true,
    }),
    activeSessionId: "s1",
  };
  const bp = toBlueprint(layout);
  const back = rehydrate(bp);
  const leaf2 = collectLeaves(back.root)[0];
  // Unlike sessionId (always regenerated on rehydrate), claudeSessionId must
  // survive verbatim — it's what --resume is keyed on across app restarts.
  expect(leaf2.session.claudeSessionId).toBe("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
  expect(leaf2.session.claudeSessionStarted).toBe(true);
});

it("leaves claudeSessionId/claudeSessionStarted undefined for a session that never had one", () => {
  const layout = { root: makeLeaf({ sessionId: "s1", kind: "terminal", status: "working" }), activeSessionId: "s1" };
  const back = rehydrate(toBlueprint(layout));
  const leaf2 = collectLeaves(back.root)[0];
  expect(leaf2.session.claudeSessionId).toBeUndefined();
  expect(leaf2.session.claudeSessionStarted).toBeUndefined();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- sessionRestore.test.ts`
Expected: FAIL — `leaf2.session.claudeSessionId` is `undefined` in both cases because neither `Session` nor the blueprint carries the field yet, so the first assertion fails (`undefined` is not `"aaaaaaaa-..."`).

- [ ] **Step 3: Add the fields to `Session`**

In `apps/desktop/src/lib/workspaceTypes.ts`, extend the `Session` type:

```typescript
export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "watch";
  status: SessionStatus;
  flagged?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  unread?: boolean;
  name?: string;
  epoch?: number;
  launchOptions?: LaunchOptions;
  // Injected on first launch only; intentionally NOT persisted to the restore blueprint.
  initialPrompt?: string;
  // The backend session id being mirrored; only set when kind === "watch".
  watchSessionId?: string;
  // The Claude Code session UUID for this pane (agent-kind only); persisted to
  // the restore blueprint so app restart can --resume instead of starting fresh.
  claudeSessionId?: string;
  // Whether `claude` has actually been launched with claudeSessionId at least
  // once. Undefined/false means the next launch should use --session-id;
  // true means it should use --resume.
  claudeSessionStarted?: boolean;
};
```

- [ ] **Step 4: Carry the fields through the blueprint in `sessionRestore.ts`**

Update `RestorableNode`:

```typescript
export type RestorableNode =
  | {
      type: "leaf";
      kind: Session["kind"];
      name?: string;
      flagged?: boolean;
      launchOptions?: LaunchOptions;
      claudeSessionId?: string;
      claudeSessionStarted?: boolean;
    }
  | { type: "split"; direction: SplitDirection; sizes: number[]; children: RestorableNode[] };
```

Update `nodeToBlueprint`:

```typescript
function nodeToBlueprint(node: PaneNode): RestorableNode {
  if (node.type === "leaf") {
    return {
      type: "leaf",
      kind: node.session.kind,
      name: node.session.name,
      flagged: node.session.flagged,
      launchOptions: node.session.launchOptions,
      claudeSessionId: node.session.claudeSessionId,
      claudeSessionStarted: node.session.claudeSessionStarted,
    };
  }
  return {
    type: "split",
    direction: node.direction,
    sizes: node.sizes,
    children: node.children.map(nodeToBlueprint),
  };
}
```

Update `blueprintToNode`:

```typescript
function blueprintToNode(bp: RestorableNode): PaneNode {
  if (bp.type === "leaf") {
    return makeLeaf({
      sessionId: crypto.randomUUID(),
      kind: bp.kind,
      status: "working",
      name: bp.name,
      flagged: bp.flagged,
      epoch: 0,
      launchOptions: bp.launchOptions,
      claudeSessionId: bp.claudeSessionId,
      claudeSessionStarted: bp.claudeSessionStarted,
    });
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

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- sessionRestore.test.ts`
Expected: PASS — all `sessionRestore` tests, including the two new ones, pass.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/lib/sessionRestore.ts apps/desktop/src/lib/sessionRestore.test.ts
git commit -m "feat(desktop): carry claudeSessionId/claudeSessionStarted through the restore blueprint"
```

---

### Task 3: Store generates, resets, and tracks `claudeSessionId`

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts:71-77` (`makeSession`), `:85-126` (`State` type), `:791-817` (`resetSession`, `flagSession`)
- Test: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Consumes: `Session.claudeSessionId`/`claudeSessionStarted` (Task 2), `persistSessions(layouts, restorable)` (existing), `replaceSession(root, sessionId, updater)` (existing, from `@/lib/paneTree`).
- Produces: `useWorkspaces.getState().markClaudeSessionStarted(workspaceId: string, sessionId: string): void` — new store action. `makeSession` now assigns `claudeSessionId` for agent-kind sessions. `resetSession` now also rotates `claudeSessionId` and clears `claudeSessionStarted`, and persists the change (previously `resetSession` never persisted).

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/store/workspaces.test.ts`, inside the existing `describe("tree layout actions", ...)` block, after the `"addWatchSession seeds a watch-kind leaf..."` test:

```typescript
  it("addSession assigns a claudeSessionId to a new agent-kind leaf", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const leaf = leavesOf(id)[0];
    expect(leaf.session.claudeSessionId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(leaf.session.claudeSessionStarted).toBeUndefined();
  });

  it("addTerminalSession does not assign a claudeSessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addTerminalSession(id);
    expect(leavesOf(id)[0].session.claudeSessionId).toBeUndefined();
  });

  it("markClaudeSessionStarted flips claudeSessionStarted to true", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markClaudeSessionStarted(id, sid);
    expect(leavesOf(id)[0].session.claudeSessionStarted).toBe(true);
  });

  it("markClaudeSessionStarted is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const before = leavesOf(id)[0].session;
    useWorkspaces.getState().markClaudeSessionStarted(id, "nonexistent-session");
    expect(leavesOf(id)[0].session).toEqual(before);
  });
```

Add after the existing `"resetSession clears unread"` test:

```typescript
  it("resetSession rotates claudeSessionId and clears claudeSessionStarted", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markClaudeSessionStarted(id, sid);
    const before = leavesOf(id)[0].session.claudeSessionId;

    useWorkspaces.getState().resetSession(id, sid);

    const after = leavesOf(id)[0].session;
    expect(after.claudeSessionId).not.toBe(before);
    expect(after.claudeSessionId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(after.claudeSessionStarted).toBeUndefined();
  });
```

Add a new `describe` block in the "persist side effects" section (after the existing `"flagSession persists the blueprint with the flagged field"` test, around line 1112):

```typescript
  it("markClaudeSessionStarted persists the blueprint with claudeSessionStarted", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().markClaudeSessionStarted("ws-1", sid);

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root.claudeSessionStarted).toBe(true);
  });

  it("resetSession persists the rotated claudeSessionId", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().resetSession("ws-1", sid);

    const saved = lastSavedSessions();
    expect(saved["ws-1"].root.claudeSessionId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts`
Expected: FAIL — `markClaudeSessionStarted` doesn't exist on the store (TypeError), `claudeSessionId` is `undefined` after `addSession`, and `resetSession` doesn't rotate or persist it.

- [ ] **Step 3: Update `makeSession`**

In `apps/desktop/src/store/workspaces.ts`, update `makeSession` (around line 71):

```typescript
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

- [ ] **Step 4: Add `markClaudeSessionStarted` to the `State` type**

In the `State` type (around line 124, right after `flagSession`), add:

```typescript
  flagSession: (workspaceId: string, sessionId: string, flagged: boolean) => void;
  markClaudeSessionStarted: (workspaceId: string, sessionId: string) => void;
  focusAdjacentPane: (direction: "left" | "right" | "up" | "down") => void;
```

- [ ] **Step 5: Implement `markClaudeSessionStarted` and update `resetSession`**

In the store implementation, add `markClaudeSessionStarted` right after the existing `flagSession` action (around line 817):

```typescript
  markClaudeSessionStarted: (workspaceId, sessionId) => {
    // claudeSessionStarted is part of the restore blueprint — persist immediately,
    // same as flagSession. No-op (and no persist) if already true or the
    // session isn't found — replaceSession returns the same root reference.
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = replaceSession(layout.root, sessionId, (sess) =>
        sess.claudeSessionStarted ? sess : { ...sess, claudeSessionStarted: true },
      );
      if (root === layout.root) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },
```

Replace the existing `resetSession` action (around line 791) with:

```typescript
  resetSession: (workspaceId, sessionId) => {
    // epoch/status/unread are runtime-only; intentionally NOT persisted to the
    // restore blueprint. claudeSessionId/claudeSessionStarted ARE persisted —
    // a reset means the next launch starts a genuinely new Claude conversation.
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = replaceSession(layout.root, sessionId, (sess) => ({
        ...sess,
        epoch: (sess.epoch ?? 0) + 1,
        status: "working" as const,
        unread: false,
        claudeSessionId: sess.kind === "agent" ? crypto.randomUUID() : sess.claudeSessionId,
        claudeSessionStarted: undefined,
      }));
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts`
Expected: PASS — all `workspaces` tests, including the new ones, pass.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(desktop): store tracks and rotates Claude session ids"
```

---

### Task 4: `Terminal` and `SessionPane` expose an `onFirstOutput` callback prop

**Files:**
- Modify: `apps/desktop/src/components/Terminal.tsx:43-70, 325-342`
- Modify: `apps/desktop/src/components/SessionPane.tsx:18-78, 307-330`
- Test: `apps/desktop/src/components/Terminal.test.tsx`, `apps/desktop/src/components/SessionPane.test.tsx`

**Interfaces:**
- Consumes: nothing new.
- Produces: `Terminal` gains an optional `onFirstOutput?: () => void` prop, called (in addition to the existing internal `setConnecting(false)`) the first time the PTY produces output. `SessionPane` gains the same optional prop and forwards it to `Terminal` unchanged.

- [ ] **Step 1: Write the failing test for `Terminal`**

Add to `apps/desktop/src/components/Terminal.test.tsx`. First find the existing render helper used by other tests in this file (look for a function like `renderTerminal(...)` near the top of the test body, after the mocks) and use the same pattern. Add this test in a `describe("Terminal onFirstOutput", ...)` block, placed after the existing top-level describe blocks:

```typescript
describe("Terminal onFirstOutput prop", () => {
  it("invokes the onFirstOutput prop when the PTY reports first output", () => {
    const onFirstOutput = vi.fn();
    render(
      <Terminal
        sessionId="s1" ptyId="s1:0" kind="agent" command="claude" args={[]}
        visible onFirstOutput={onFirstOutput}
      />,
    );
    act(() => { h.ptyOpts!.onFirstOutput?.(); });
    expect(onFirstOutput).toHaveBeenCalledTimes(1);
  });

  it("does not throw when onFirstOutput is not provided", () => {
    render(<Terminal sessionId="s1" ptyId="s1:0" kind="agent" command="claude" args={[]} visible />);
    expect(() => act(() => { h.ptyOpts!.onFirstOutput?.(); })).not.toThrow();
  });
});
```

If the file's existing tests use a shared render helper with different required props, match that helper's call shape instead of the inline `render(<Terminal .../>)` shown above — check the file for the pattern other `describe` blocks use before finalizing this step.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- Terminal.test.tsx`
Expected: FAIL — TypeScript/runtime error, `onFirstOutput` is not a valid prop on `Terminal` yet (or the callback is simply never invoked).

- [ ] **Step 3: Implement the `Terminal` prop**

In `apps/desktop/src/components/Terminal.tsx`, add to the `Props` type (around line 61, after `onTitle`):

```typescript
  onTitle?: (title: string) => void;
  /** Called once, the first time the PTY produces output — used to mark a
   * Claude session as actually launched (so a future relaunch resumes it). */
  onFirstOutput?: () => void;
```

Add `onFirstOutput` to the destructured props (around line 69):

```typescript
export const Terminal = forwardRef<TerminalHandle, Props>(function Terminal(
  { sessionId, ptyId, kind, watchSessionId, workspaceId, command, args, cwd, env, deterministic, remoteHost, statusPath, fontSize, visible, rendererPool = DEFAULT_RENDERER_POOL, onExit, onEvent, onShortcut, onTitle, onFirstOutput },
  ref,
) {
```

Update the `usePtySession` call (around line 325-342) so the internal `onFirstOutput` option also calls the prop:

```typescript
  usePtySession(ptyId, xtermRef, {
    command,
    args,
    cwd,
    env,
    workspaceId,
    deterministic,
    remoteHost,
    statusPath,
    enabled: kind !== "watch",
    onFirstOutput: () => {
      setConnecting(false);
      onFirstOutput?.();
    },
    onExit: (code) => {
      setConnecting(false);
      onExit?.(code, Date.now() - startedAtRef.current);
    },
    onEvent,
    onTitle,
  });
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- Terminal.test.tsx`
Expected: PASS.

- [ ] **Step 5: Write the failing test for `SessionPane`**

Add to `apps/desktop/src/components/SessionPane.test.tsx`, in a new `describe` block after the existing ones:

```typescript
describe("SessionPane onFirstOutput", () => {
  it("forwards onFirstOutput to Terminal", () => {
    const onFirstOutput = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession()} onFirstOutput={onFirstOutput} />);
    expect(Terminal).toHaveBeenCalledWith(
      expect.objectContaining({ onFirstOutput }),
      expect.anything(),
    );
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- SessionPane.test.tsx`
Expected: FAIL — `onFirstOutput` isn't a `SessionPane` prop, so `Terminal` is never called with it (`expect.objectContaining` assertion fails).

- [ ] **Step 7: Implement the `SessionPane` prop**

In `apps/desktop/src/components/SessionPane.tsx`, add to the `Props` type (around line 46, after `onTitleDetected`):

```typescript
  onTitleDetected?: (title: string) => void;
  onFirstOutput?: () => void;
```

Add to the destructured props (around line 77):

```typescript
  onTitleDetected,
  onFirstOutput,
}: Props) {
```

Pass it to `<Terminal>` (around line 309-329, add after `onTitle`):

```typescript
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
          deterministic={deterministic}
          remoteHost={remoteHost}
          statusPath={statusPath}
          fontSize={fontSize}
          visible={visible}
          onExit={onExit}
          onEvent={onEvent}
          onShortcut={onShortcut}
          onTitle={onTitleDetected}
          onFirstOutput={onFirstOutput}
        />
```

- [ ] **Step 8: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- SessionPane.test.tsx`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add apps/desktop/src/components/Terminal.tsx apps/desktop/src/components/Terminal.test.tsx apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat(desktop): thread an onFirstOutput callback through Terminal and SessionPane"
```

---

### Task 5: Wire `App.tsx` — pass `claudeSession` to `buildCommand`, mark started on first output

**Files:**
- Modify: `apps/desktop/src/App.tsx:47-68` (store selectors), `:506-511` (the `buildCommand` call), `:565-580` (the `<SessionPane>` call)

**Interfaces:**
- Consumes: `buildCommand(..., claudeSession?)` (Task 1), `Session.claudeSessionId`/`claudeSessionStarted` (Task 2), `useWorkspaces.getState().markClaudeSessionStarted` (Task 3), `SessionPane`'s `onFirstOutput` prop (Task 4).
- Produces: nothing new for other tasks — this is the final integration point. No unit test (this file has no existing test suite exercising this render path); verified via the manual test in Step 3 below.

- [ ] **Step 1: Add the `markClaudeSessionStarted` selector**

In `apps/desktop/src/App.tsx`, add a new selector line right after the existing `flagSession` selector (around line 63):

```typescript
  const flagSession = useWorkspaces((s) => s.flagSession);
  const markClaudeSessionStarted = useWorkspaces((s) => s.markClaudeSessionStarted);
```

- [ ] **Step 2: Pass `claudeSession` to `buildCommand` and `onFirstOutput` to `SessionPane`**

Update the `buildCommand` call (around line 506-511):

```typescript
                            const cmd =
                              session.kind === "terminal"
                                ? buildTerminalCommand(ws.folder, ws.remoteHost)
                                : session.kind === "watch"
                                  ? { command: "", args: [] as string[], cwd: undefined }
                                  : buildCommand(
                                      ws.agentId, ws.folder, ws.remoteHost, remoteStatus,
                                      session.launchOptions, session.initialPrompt,
                                      session.claudeSessionId
                                        ? { id: session.claudeSessionId, resume: !!session.claudeSessionStarted }
                                        : undefined,
                                    );
```

Add `onFirstOutput` to the `<SessionPane>` call — insert after the existing `onTitleDetected` prop (around line 578, right before `onShortcut`):

```typescript
                                onTitleDetected={
                                  session.kind === "agent" && !session.name
                                    ? (title) => {
                                        const derived = deriveSessionTitle(title);
                                        if (derived) applyDerivedTitle(wsId, session.sessionId, derived);
                                      }
                                    : undefined
                                }
                                onFirstOutput={
                                  session.kind === "agent" && session.claudeSessionId && !session.claudeSessionStarted
                                    ? () => markClaudeSessionStarted(wsId, session.sessionId)
                                    : undefined
                                }
                                onShortcut={isActiveWs ? handleShortcut : () => false}
```

- [ ] **Step 3: Manually verify end-to-end**

Run: `pnpm tauri:dev` (from `apps/desktop/`)

1. Create or open a local workspace, launch an agent pane, send it a message (e.g. "what's 2+2"), wait for a reply.
2. Quit the app fully (not just close the window if it backgrounds — actually exit the process).
3. Reopen the app, open the same workspace.
4. Confirm the pane's terminal shows `claude --resume <uuid>` being invoked (visible briefly in the terminal, or infer from the conversation continuing) and that asking a follow-up question (e.g. "what did I just ask you?") gets an answer referencing the prior turn — proving the conversation resumed rather than starting fresh.
5. Close a pane, reopen the app again, confirm the closed pane does not reappear (unaffected — sanity check that closing still works as before).
6. Click "Reset session" on a pane, confirm the terminal restarts with a fresh `claude --session-id <new-uuid>` (no `--resume`), and a follow-up "what did I just ask you?" gets no memory of the prior conversation.

- [ ] **Step 4: Run the full desktop test suite**

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS — all existing and new tests green.

- [ ] **Step 5: Typecheck**

Run: `pnpm -r typecheck`
Expected: PASS — no type errors introduced by the new `claudeSession` parameter, `Session` fields, or component props.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/App.tsx
git commit -m "feat(desktop): resume the Claude Code conversation when a restored pane relaunches"
```

---

## Post-implementation

Update `docs/architecture.md` if it documents the pane restore flow, noting that agent panes now resume their Claude Code conversation (via `--resume`) rather than just restoring layout — per the project's CLAUDE.md rule to keep `docs/` current when a change alters how things fit together. Check whether `docs/architecture.md` currently describes `sessionRestore.ts` / the restore blueprint before deciding whether an addition is warranted.
