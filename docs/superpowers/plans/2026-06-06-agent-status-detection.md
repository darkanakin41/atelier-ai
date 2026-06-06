# Semantic Agent Status Detection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Atelier's 3-state session model (`running/waiting/exited`) with a semantic `blocked/working/done/idle/exited` machine, detected off the PTY stream and aggregated per-workspace in the Sidebar.

**Architecture:** A pure reducer (`sessionStatus.ts`) owns all transition logic. `usePtySession` translates raw PTY output + a quiescence timer into semantic events and reports them via one `onEvent` callback. The Zustand store runs the reducer via `applySessionEvent`. The Sidebar reads `aggregateStatus(sessions)`.

**Tech Stack:** React 19 + TypeScript, Zustand, Vitest, xterm.js. Desktop package only (`apps/desktop`). No Rust changes.

**Spec:** `docs/superpowers/specs/2026-06-06-agent-status-detection-design.md`

---

## File structure

| File | Responsibility | Action |
|---|---|---|
| `apps/desktop/src/lib/sessionStatus.ts` | `SessionStatus`, `SessionEvent`, `reduceStatus`, `aggregateStatus` — pure | Create |
| `apps/desktop/src/lib/sessionStatus.test.ts` | reducer + aggregation tests | Create |
| `apps/desktop/src/lib/claudePatterns.ts` | add `isIdlePrompt` | Modify |
| `apps/desktop/src/lib/claudePatterns.test.ts` | `isIdlePrompt` tests | Create |
| `apps/desktop/src/store/workspaces.ts` | widen `Session.status`; `applySessionEvent`; drop `markWaiting`/`markRunning`/`markExited` | Modify |
| `apps/desktop/src/store/workspaces.test.ts` | test `applySessionEvent` | Modify |
| `apps/desktop/src/lib/usePtySession.ts` | quiescence timer + matchers → `onEvent` | Modify |
| `apps/desktop/src/lib/usePtySession.test.tsx` | timer/event tests | Modify |
| `apps/desktop/src/components/Terminal.tsx` | swap `onWaiting`/`onInteract` → `onEvent` | Modify |
| `apps/desktop/src/components/SessionPane.tsx` | thread `onEvent` | Modify |
| `apps/desktop/src/App.tsx` | wire `applySessionEvent`; `focused` on pane click | Modify |
| `apps/desktop/src/components/atoms/StatusDot.tsx` | 5-state union + cues | Modify |
| `apps/desktop/src/components/atoms/WorkspaceAvatar.tsx` | accept `status` | Modify |
| `apps/desktop/src/components/molecules/WorkspaceRow.tsx` | consume `status` | Modify |
| `apps/desktop/src/components/Sidebar.tsx` | compute `aggregateStatus` | Modify |
| `apps/desktop/src/components/molecules/CommandPaletteWorkspaceItem.tsx` | map `running`→`working` | Modify |

**Reducer event set (final):** `started | blocked | done | submitted | focused | exited`. `started` and `submitted` both map to `working`; there is no separate `working` event.

---

### Task 1: `sessionStatus.ts` — pure reducer + aggregation

**Files:**
- Create: `apps/desktop/src/lib/sessionStatus.ts`
- Test: `apps/desktop/src/lib/sessionStatus.test.ts`

- [ ] **Step 1: Write the failing tests**

```typescript
// apps/desktop/src/lib/sessionStatus.test.ts
import { describe, it, expect } from "vitest";
import { reduceStatus, aggregateStatus, type SessionStatus } from "./sessionStatus";

describe("reduceStatus (agent)", () => {
  it("started -> working", () => {
    expect(reduceStatus("idle", "started", "agent")).toBe("working");
  });
  it("working + blocked -> blocked", () => {
    expect(reduceStatus("working", "blocked", "agent")).toBe("blocked");
  });
  it("working + done -> done", () => {
    expect(reduceStatus("working", "done", "agent")).toBe("done");
  });
  it("blocked + done is ignored (stays blocked)", () => {
    expect(reduceStatus("blocked", "done", "agent")).toBe("blocked");
  });
  it("done + focused -> idle", () => {
    expect(reduceStatus("done", "focused", "agent")).toBe("idle");
  });
  it("working + focused stays working", () => {
    expect(reduceStatus("working", "focused", "agent")).toBe("working");
  });
  it("blocked + focused stays blocked", () => {
    expect(reduceStatus("blocked", "focused", "agent")).toBe("blocked");
  });
  it("submitted -> working from any non-exited state", () => {
    expect(reduceStatus("blocked", "submitted", "agent")).toBe("working");
    expect(reduceStatus("done", "submitted", "agent")).toBe("working");
    expect(reduceStatus("idle", "submitted", "agent")).toBe("working");
  });
  it("exited is terminal", () => {
    expect(reduceStatus("working", "exited", "agent")).toBe("exited");
    expect(reduceStatus("exited", "submitted", "agent")).toBe("exited");
    expect(reduceStatus("exited", "started", "agent")).toBe("working"); // restart/reset
  });
});

describe("reduceStatus (terminal)", () => {
  it("ignores agent events; only working/exited", () => {
    expect(reduceStatus("working", "blocked", "terminal")).toBe("working");
    expect(reduceStatus("working", "done", "terminal")).toBe("working");
    expect(reduceStatus("working", "exited", "terminal")).toBe("exited");
    expect(reduceStatus("exited", "started", "terminal")).toBe("working");
  });
});

describe("aggregateStatus", () => {
  const agent = (status: SessionStatus) => ({ status, kind: "agent" as const });
  it("blocked beats everything", () => {
    expect(aggregateStatus([agent("working"), agent("blocked"), agent("done")])).toBe("blocked");
  });
  it("done beats working and idle", () => {
    expect(aggregateStatus([agent("working"), agent("done"), agent("idle")])).toBe("done");
  });
  it("working beats idle", () => {
    expect(aggregateStatus([agent("idle"), agent("working")])).toBe("working");
  });
  it("all idle -> idle", () => {
    expect(aggregateStatus([agent("idle"), agent("idle")])).toBe("idle");
  });
  it("ignores exited unless all exited", () => {
    expect(aggregateStatus([agent("exited"), agent("working")])).toBe("working");
    expect(aggregateStatus([agent("exited"), agent("exited")])).toBe("exited");
  });
  it("empty -> idle", () => {
    expect(aggregateStatus([])).toBe("idle");
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @atelier/desktop test sessionStatus`
Expected: FAIL — `Cannot find module './sessionStatus'`.

- [ ] **Step 3: Write the implementation**

```typescript
// apps/desktop/src/lib/sessionStatus.ts
export type SessionStatus = "blocked" | "working" | "done" | "idle" | "exited";

export type SessionEvent = "started" | "blocked" | "done" | "submitted" | "focused" | "exited";

export type SessionKind = "agent" | "terminal";

export function reduceStatus(
  current: SessionStatus,
  event: SessionEvent,
  kind: SessionKind,
): SessionStatus {
  if (event === "exited") return "exited";
  if (event === "started") return "working";
  if (current === "exited") return "exited";

  if (kind === "terminal") {
    // Terminals have no semantic turn — only alive (working) or exited.
    return event === "submitted" ? "working" : current;
  }

  switch (event) {
    case "blocked":
      return "blocked";
    case "submitted":
      return "working";
    case "done":
      return current === "working" ? "done" : current;
    case "focused":
      return current === "done" ? "idle" : current;
  }
}

const PRIORITY: SessionStatus[] = ["blocked", "done", "working", "idle"];

export function aggregateStatus(
  sessions: { status: SessionStatus; kind: SessionKind }[],
): SessionStatus {
  const active = sessions.filter((s) => s.status !== "exited");
  if (active.length === 0) return sessions.length > 0 ? "exited" : "idle";
  for (const status of PRIORITY) {
    if (active.some((s) => s.status === status)) return status;
  }
  return "idle";
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @atelier/desktop test sessionStatus`
Expected: PASS (all cases).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/sessionStatus.ts apps/desktop/src/lib/sessionStatus.test.ts
git commit -m "feat: session status reducer and workspace aggregation (#1)"
```

---

### Task 2: `isIdlePrompt` matcher

**Files:**
- Modify: `apps/desktop/src/lib/claudePatterns.ts`
- Test: `apps/desktop/src/lib/claudePatterns.test.ts` (create)

**Context:** `isIdlePrompt` is a best-effort fast path to `done`; the quiescence timer (Task 4) drives `done` even when this never matches. Match Claude Code's idle composer hint line (`? for shortcuts`), ANSI-stripped. Keep it conservative — a false positive briefly mislabels working as done; the next output chunk re-emits `working` (Task 4).

- [ ] **Step 1: Write the failing tests**

```typescript
// apps/desktop/src/lib/claudePatterns.test.ts
import { describe, it, expect } from "vitest";
import { isWaitingForInput, isIdlePrompt } from "./claudePatterns";

describe("isWaitingForInput", () => {
  it("matches [y/n]", () => expect(isWaitingForInput("Allow? [y/n]")).toBe(true));
  it("matches the selection cursor", () => expect(isWaitingForInput("❯ 1. Yes")).toBe(true));
  it("ignores plain output", () => expect(isWaitingForInput("Writing file...")).toBe(false));
});

describe("isIdlePrompt", () => {
  it("matches the idle shortcuts hint", () => {
    expect(isIdlePrompt("\x1b[2m? for shortcuts\x1b[0m")).toBe(true);
  });
  it("matches case-insensitively", () => {
    expect(isIdlePrompt("? for Shortcuts")).toBe(true);
  });
  it("does not match working output", () => {
    expect(isIdlePrompt("Running tests... 42 passed")).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @atelier/desktop test claudePatterns`
Expected: FAIL — `isIdlePrompt is not a function`.

- [ ] **Step 3: Add the implementation**

Append to `apps/desktop/src/lib/claudePatterns.ts` (the `ANSI_RE` const already exists at the top — reuse it):

```typescript
const IDLE_PATTERNS = [
  /\?\s*for\s*shortcuts/i, // Claude Code's idle composer hint bar
];

export function isIdlePrompt(chunk: string): boolean {
  const stripped = chunk.replace(ANSI_RE, "");
  return IDLE_PATTERNS.some((p) => p.test(stripped));
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @atelier/desktop test claudePatterns`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/claudePatterns.ts apps/desktop/src/lib/claudePatterns.test.ts
git commit -m "feat: isIdlePrompt matcher for done fast-path (#1)"
```

---

### Task 3: Store — widen `Session.status` and add `applySessionEvent`

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts` (type at `:19-25`, `makeSession` `:53-55`, State type `:81-85`, actions `:492-550`, `resetSession` `:571-589`)
- Test: `apps/desktop/src/store/workspaces.test.ts`

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/store/workspaces.test.ts` (follow the file's existing setup — it already constructs the store and seeds a workspace + layout; mirror an existing session-mutation test such as the `markExited` one):

```typescript
import { reduceStatus } from "@/lib/sessionStatus";

it("applySessionEvent drives status through the reducer", () => {
  const store = useWorkspaces.getState();
  // seed one agent session via addSession (existing helper in this suite)
  store.addSession(WS_ID);
  const sid = useWorkspaces.getState().layouts[WS_ID].sessions[0].sessionId;

  store.applySessionEvent(WS_ID, sid, "blocked");
  expect(sessionStatusOf(WS_ID, sid)).toBe("blocked");

  store.applySessionEvent(WS_ID, sid, "submitted");
  expect(sessionStatusOf(WS_ID, sid)).toBe("working");

  store.applySessionEvent(WS_ID, sid, "done");
  expect(sessionStatusOf(WS_ID, sid)).toBe("done");

  store.applySessionEvent(WS_ID, sid, "focused");
  expect(sessionStatusOf(WS_ID, sid)).toBe("idle");
});
```

Add this helper near the top of the test file (after imports):

```typescript
const sessionStatusOf = (wsId: string, sid: string) =>
  useWorkspaces.getState().layouts[wsId].sessions.find((s) => s.sessionId === sid)?.status;
```

> `WS_ID` and the store reset/seed pattern already exist in this suite — reuse them. If the existing tests reference `markWaiting`/`markRunning`/`markExited`, update those assertions to use `applySessionEvent(wsId, sid, "blocked" | "submitted" | "exited")` respectively.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @atelier/desktop test workspaces`
Expected: FAIL — `applySessionEvent is not a function` (and any old `markWaiting`/`markRunning`/`markExited` references now type-error).

- [ ] **Step 3: Edit the store**

In `apps/desktop/src/store/workspaces.ts`:

1. Add import at top:
```typescript
import { reduceStatus, type SessionStatus, type SessionEvent } from "@/lib/sessionStatus";
```

2. Change the `Session` type (`:19-25`) — replace the inline status union:
```typescript
export type Session = {
  sessionId: string;
  kind: "agent" | "terminal";
  status: SessionStatus;
  name?: string;
  epoch?: number;
};
```

3. `makeSession` (`:53-55`) — initial status:
```typescript
function makeSession(kind: "agent" | "terminal" = "agent"): Session {
  return { sessionId: crypto.randomUUID(), kind, status: "working" };
}
```

4. In the `State` type, replace the three lines `markExited`, `markWaiting`, `markRunning` (`:81-83`) with:
```typescript
  applySessionEvent: (workspaceId: string, sessionId: string, event: SessionEvent) => void;
```

5. Replace the three action implementations `markExited` (`:492-510`), `markWaiting` (`:512-530`), and `markRunning` (`:532-550`) with a single action:
```typescript
  applySessionEvent: (workspaceId, sessionId, event) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      return {
        layouts: {
          ...s.layouts,
          [workspaceId]: {
            ...layout,
            sessions: layout.sessions.map((session) =>
              session.sessionId === sessionId
                ? { ...session, status: reduceStatus(session.status, event, session.kind) }
                : session,
            ),
          },
        },
      };
    });
  },
```

6. `resetSession` (`:582`) — change the reset status literal from `"running"` to `"working"`:
```typescript
                ? { ...sess, epoch: (sess.epoch ?? 0) + 1, status: "working" as const }
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @atelier/desktop test workspaces`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat: applySessionEvent store action over reducer (#1)"
```

---

### Task 4: `usePtySession` — quiescence timer + event emission

**Files:**
- Modify: `apps/desktop/src/lib/usePtySession.ts`
- Test: `apps/desktop/src/lib/usePtySession.test.tsx`

**Context:** Replace the `onWaiting`/`onInteract` callbacks with a single `onEvent?: (event: SessionEvent) => void`. The hook is the only place with the quiescence timer.

- [ ] **Step 1: Update/replace the relevant tests**

In `apps/desktop/src/lib/usePtySession.test.tsx`, replace the `onWaiting`/`onInteract` tests with `onEvent` equivalents and add a quiescence test. Mirror the existing `capturedDataHandler` harness already in the file:

```typescript
it("emits 'blocked' when PTY data contains a [y/n] prompt", async () => {
  const term = makeFakeTerm();
  const ref = { current: term };
  const onEvent = vi.fn();
  renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
  await act(async () => {});
  act(() => { capturedDataHandler?.("s1", "Allow bash command? [y/n] "); });
  expect(onEvent).toHaveBeenCalledWith("blocked");
});

it("emits 'submitted' when the user presses Enter", async () => {
  const term = makeFakeTerm();
  const ref = { current: term };
  const onEvent = vi.fn();
  renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
  await act(async () => {});
  act(() => { term._fireData("\r"); });
  expect(onEvent).toHaveBeenCalledWith("submitted");
});

it("emits 'done' after the quiescence window of silence", async () => {
  vi.useFakeTimers();
  const term = makeFakeTerm();
  const ref = { current: term };
  const onEvent = vi.fn();
  renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
  await act(async () => {});
  act(() => { capturedDataHandler?.("s1", "thinking..."); }); // ordinary output arms the timer
  act(() => { vi.advanceTimersByTime(1300); });
  expect(onEvent).toHaveBeenCalledWith("done");
  vi.useRealTimers();
});

it("a blocked prompt cancels the pending 'done' timer", async () => {
  vi.useFakeTimers();
  const term = makeFakeTerm();
  const ref = { current: term };
  const onEvent = vi.fn();
  renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
  await act(async () => {});
  act(() => { capturedDataHandler?.("s1", "working..."); });
  act(() => { capturedDataHandler?.("s1", "Allow? [y/n]"); });
  act(() => { vi.advanceTimersByTime(1300); });
  expect(onEvent).not.toHaveBeenCalledWith("done");
  expect(onEvent).toHaveBeenCalledWith("blocked");
  vi.useRealTimers();
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @atelier/desktop test usePtySession`
Expected: FAIL — `onEvent` not called / option not supported.

- [ ] **Step 3: Rewrite the hook**

Replace `apps/desktop/src/lib/usePtySession.ts` with:

```typescript
import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import tauriTransport from "./SessionManager";
import { PtyStreamer } from "./ptyStreaming";
import { isWaitingForInput, isIdlePrompt } from "./claudePatterns";
import type { SessionEvent } from "./sessionStatus";

const QUIESCENCE_MS = 1200;

type Options = {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  workspaceId?: string;
  onExit?: (code: number) => void;
  onEvent?: (event: SessionEvent) => void;
};

export function usePtySession(
  sessionId: string,
  termRef: RefObject<XTerm | null>,
  options: Options,
) {
  useEffect(() => {
    let disposed = false;
    let unlistenData: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    let writeDisposable: { dispose: () => void } | undefined;
    let resizeDisposable: { dispose: () => void } | undefined;
    const streamer = new PtyStreamer(crypto.randomUUID());

    (async () => {
      const term = termRef.current;
      if (!term) return;

      let started = false;
      let lastInteractAt = 0;
      let settled = false; // true after we emitted 'blocked' or 'done'
      let quiescenceTimer: ReturnType<typeof setTimeout> | undefined;
      const INTERACT_COOLDOWN_MS = 3000;

      const armQuiescence = () => {
        if (quiescenceTimer) clearTimeout(quiescenceTimer);
        quiescenceTimer = setTimeout(() => {
          options.onEvent?.("done");
          settled = true;
        }, QUIESCENCE_MS);
      };

      unlistenData = tauriTransport.onData((id, data) => {
        if (id !== sessionId) return;
        term.write(data);
        streamer.forward(data);

        if (isWaitingForInput(data) && Date.now() - lastInteractAt > INTERACT_COOLDOWN_MS) {
          if (quiescenceTimer) clearTimeout(quiescenceTimer);
          options.onEvent?.("blocked");
          settled = true;
          return;
        }
        if (isIdlePrompt(data)) {
          if (quiescenceTimer) clearTimeout(quiescenceTimer);
          options.onEvent?.("done");
          settled = true;
          return;
        }
        // Ordinary working output: re-enter 'working' if we had settled, then re-arm.
        if (settled) {
          options.onEvent?.("submitted");
          settled = false;
        }
        armQuiescence();
      });
      unlistenExit = tauriTransport.onExit((id, exitCode) => {
        if (id !== sessionId || !started) return;
        if (quiescenceTimer) clearTimeout(quiescenceTimer);
        const code = exitCode ?? 0;
        term.writeln(`\r\n[process exited with code ${code}]`);
        options.onExit?.(code);
        void streamer.close(exitCode);
        tauriTransport.kill(sessionId);
      });

      if (disposed) return;

      try {
        await tauriTransport.start({
          id: sessionId,
          command: options.command,
          args: options.args,
          cwd: options.cwd,
          env: options.env ?? {},
          rows: term.rows,
          cols: term.cols,
        });
        if (disposed) return;
        started = true;
        writeDisposable = term.onData((data) => {
          tauriTransport.write(sessionId, data);
          if (data === "\r" || data === "\r\n") {
            lastInteractAt = 0;
            settled = false;
            options.onEvent?.("submitted");
            armQuiescence();
          } else {
            lastInteractAt = Date.now();
          }
        });
        resizeDisposable = term.onResize(({ rows, cols }) => {
          tauriTransport.resize(sessionId, rows, cols);
        });
        if (options.workspaceId) {
          void streamer.start(options.workspaceId);
        }
      } catch (err) {
        term.writeln(`\r\n[failed to start pty: ${String(err)}]`);
      }

      return () => {
        if (quiescenceTimer) clearTimeout(quiescenceTimer);
      };
    })();

    return () => {
      disposed = true;
      writeDisposable?.dispose();
      resizeDisposable?.dispose();
      unlistenData?.();
      unlistenExit?.();
      tauriTransport.kill(sessionId);
      void streamer.close(null);
    };
  }, [sessionId]); // command/args/cwd/env intentionally omitted — launch-time only
}
```

> Note: the inner `return` cleanup for the timer is defensive; the outer `return` (effect cleanup) already disposes listeners. `quiescenceTimer` is closed over inside the async IIFE — the outer cleanup cannot see it, so the timer is cleared on `exit` and re-arm. This is acceptable: the timer is at most one pending 1.2 s callback and `options.onEvent` is stable. If lint flags the inner return as unused, delete it.

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @atelier/desktop test usePtySession`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/usePtySession.ts apps/desktop/src/lib/usePtySession.test.tsx
git commit -m "feat: PTY quiescence timer and semantic event emission (#1)"
```

---

### Task 5: Thread `onEvent` through `Terminal` and `SessionPane`

**Files:**
- Modify: `apps/desktop/src/components/Terminal.tsx` (props `:29-31`, destructure `:37`, hook call `:183`)
- Modify: `apps/desktop/src/components/SessionPane.tsx` (props `:41-42`, destructure `:65-66`, Terminal usage `:231-232`)

No new tests (pure prop plumbing; covered by typecheck + Task 4).

- [ ] **Step 1: Edit `Terminal.tsx`**

Replace the two prop lines (`:30-31`):
```typescript
  onEvent?: (event: import("@/lib/sessionStatus").SessionEvent) => void;
```
Update the destructure (`:37`) — replace `onWaiting, onInteract` with `onEvent`. Update the hook call (`:183`):
```typescript
  usePtySession(ptyId, xtermRef, { command, args, cwd, env, workspaceId, onExit, onEvent });
```

- [ ] **Step 2: Edit `SessionPane.tsx`**

Replace the two prop lines (`:41-42`) with:
```typescript
  onEvent?: (event: import("@/lib/sessionStatus").SessionEvent) => void;
```
Replace `onWaiting, onInteract` in the destructure (`:65-66`) with `onEvent`. Replace the two Terminal props (`:231-232`) with:
```typescript
          onEvent={onEvent}
```

- [ ] **Step 3: Verify typecheck**

Run: `pnpm --filter @atelier/desktop exec tsc --noEmit`
Expected: errors ONLY in `App.tsx` (still passing `onWaiting`/`onInteract`) — fixed in Task 6.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src/components/Terminal.tsx apps/desktop/src/components/SessionPane.tsx
git commit -m "refactor: thread onEvent through Terminal and SessionPane (#1)"
```

---

### Task 6: Wire `App.tsx`

**Files:**
- Modify: `apps/desktop/src/App.tsx` (selectors `:49-53`, SessionPane usage `:371-385`)

- [ ] **Step 1: Replace store selectors**

In `App.tsx`, replace the three selector lines (`:49-51`, `markExited`/`markWaiting`/`markRunning`) with one:
```typescript
  const applySessionEvent = useWorkspaces((s) => s.applySessionEvent);
```

- [ ] **Step 2: Update the SessionPane wiring**

- The `onExit` handler currently calls `markExited(wsId, session.sessionId)` then toasts — replace that call with `applySessionEvent(wsId, session.sessionId, "exited")` (keep the toast).
- Replace `onWaiting={() => markWaiting(...)}` and `onInteract={() => markRunning(...)}` (`:384-385`) with:
```typescript
                              onEvent={(ev) => applySessionEvent(wsId, session.sessionId, ev)}
```
- Extend the existing `onFocus` handler (`:372`) to also emit the seen event:
```typescript
                              onFocus={() => {
                                if (!isActiveWs) return;
                                focusSession(wsId, session.sessionId);
                                applySessionEvent(wsId, session.sessionId, "focused");
                              }}
```

- [ ] **Step 3: Verify typecheck + full test**

Run: `pnpm --filter @atelier/desktop exec tsc --noEmit`
Expected: clean.
Run: `pnpm --filter @atelier/desktop test`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src/App.tsx
git commit -m "feat: wire applySessionEvent and focused/seen transition (#1)"
```

---

### Task 7: `StatusDot` — five states

**Files:**
- Modify: `apps/desktop/src/components/atoms/StatusDot.tsx`

`done` uses Tailwind `bg-sky-400` (consistent with `WorkspaceAvatar`'s `bg-emerald-400`); no new CSS var.

- [ ] **Step 1: Replace the component**

```tsx
import { cn } from "@/lib/utils";
import type { SessionStatus } from "@/lib/sessionStatus";

export function StatusDot({ status }: { status: SessionStatus }) {
  return (
    <span
      aria-label={status}
      className={cn(
        "inline-block shrink-0 rounded-full",
        status === "working" && "size-1.5 pulse-running",
        status === "blocked" && "size-1.5 pulse-running",
        status === "done"    && "size-1.5 bg-sky-400",
        status === "idle"    && "size-1.5 bg-muted-foreground/25",
        status === "exited"  && "size-1 bg-destructive/35",
      )}
      style={
        status === "working"
          ? { backgroundColor: "var(--pulse)", boxShadow: "0 0 5px var(--pulse-glow)" }
          : status === "blocked"
          ? { backgroundColor: "var(--amber)", boxShadow: "0 0 5px var(--amber-glow)" }
          : status === "done"
          ? { boxShadow: "0 0 5px rgb(56 189 248 / 0.6)" }
          : undefined
      }
    />
  );
}
```

- [ ] **Step 2: Verify typecheck**

Run: `pnpm --filter @atelier/desktop exec tsc --noEmit`
Expected: errors only where old status strings (`"running"`/`"waiting"`) are passed — `CommandPaletteWorkspaceItem` (Task 9). That's expected here.

- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src/components/atoms/StatusDot.tsx
git commit -m "feat: StatusDot supports blocked/working/done/idle/exited (#1)"
```

---

### Task 8: `WorkspaceAvatar` — accept `status`

**Files:**
- Modify: `apps/desktop/src/components/atoms/WorkspaceAvatar.tsx`

- [ ] **Step 1: Replace the component**

```tsx
import type { SessionStatus } from "@/lib/sessionStatus";

type Props = {
  name: string;
  status?: SessionStatus;
  size?: "sm" | "md";
};

function nameToHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) & 0xfffff;
  }
  return hash % 360;
}

export function WorkspaceAvatar({ name, status = "idle", size = "sm" }: Props) {
  const hue = nameToHue(name);
  const initial = (name[0] ?? "?").toUpperCase();
  const dim = size === "sm" ? "size-5 text-[9px]" : "size-6 text-[10px]";

  return (
    <div className="relative shrink-0">
      <div
        className={`${dim} flex items-center justify-center rounded font-mono font-bold text-white/90`}
        style={{ background: `hsl(${hue} 50% 40%)` }}
      >
        {initial}
      </div>
      {status === "blocked" ? (
        <div
          className="absolute -bottom-0.5 -right-0.5 size-1.5 rounded-full pulse-running ring-1 ring-card"
          style={{ backgroundColor: "var(--amber)", boxShadow: "0 0 4px var(--amber-glow)" }}
        />
      ) : status === "done" ? (
        <div className="absolute -bottom-0.5 -right-0.5 size-1.5 rounded-full bg-sky-400 ring-1 ring-card" />
      ) : status === "working" ? (
        <div className="absolute -bottom-0.5 -right-0.5 size-1.5 rounded-full bg-emerald-400 ring-1 ring-card" />
      ) : null}
    </div>
  );
}
```

- [ ] **Step 2: Verify typecheck**

Run: `pnpm --filter @atelier/desktop exec tsc --noEmit`
Expected: errors only at `WorkspaceAvatar` call sites still passing `running`/`waiting` (Sidebar + WorkspaceRow — Task 9). Expected here.

- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src/components/atoms/WorkspaceAvatar.tsx
git commit -m "feat: WorkspaceAvatar renders per-status badge (#1)"
```

---

### Task 9: Sidebar aggregation + remaining call sites

**Files:**
- Modify: `apps/desktop/src/components/molecules/WorkspaceRow.tsx` (`RowProps` `:13-20`, signature `:22`, internals `:23`, avatar `:104`, badge `:121-128`)
- Modify: `apps/desktop/src/components/Sidebar.tsx` (collapsed avatar `:66-82`, expanded `WorkspaceRow` usage)
- Modify: `apps/desktop/src/components/molecules/CommandPaletteWorkspaceItem.tsx` (`:32`)

- [ ] **Step 1: `WorkspaceRow.tsx` — take `status`**

Replace `RowProps` `waiting?: boolean;` (`:17`) with `status: SessionStatus;` and add the import:
```typescript
import type { SessionStatus } from "@/lib/sessionStatus";
```
Update the signature (`:22`):
```typescript
export function WorkspaceRow({ workspace, active, sessionCount, status, style, onOpen }: RowProps) {
```
Delete `const running = sessionCount > 0;` (`:23`). Update the avatar (`:104`):
```typescript
            <WorkspaceAvatar name={workspace.name} status={status} />
```
Replace the `waiting &&` badge block (`:121-128`) with:
```typescript
            {status === "blocked" && (
              <span
                className="rounded px-1 font-mono text-[9px] pulse-running"
                style={{ background: "var(--amber-glow)", color: "var(--amber)" }}
              >
                !
              </span>
            )}
```

- [ ] **Step 2: `Sidebar.tsx` — compute aggregate**

Add import:
```typescript
import { aggregateStatus } from "@/lib/sessionStatus";
```
In the collapsed branch (`:66-82`), replace the `running`/`waiting` derivation and avatar:
```typescript
        {sortedWorkspaces.map((ws) => {
          const status = aggregateStatus(layouts[ws.id]?.sessions ?? []);
          const active = ws.id === activeId;
          return (
            <ContextMenu key={ws.id}>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  onClick={() => openWorkspace(ws.id)}
                  title={ws.name}
                  className={cn(
                    "rounded p-1 transition-colors",
                    active ? "bg-amber/10" : "hover:bg-muted/60",
                  )}
                >
                  <WorkspaceAvatar name={ws.name} status={status} />
                </button>
              </ContextMenuTrigger>
              <WorkspaceContextMenu workspace={ws} />
            </ContextMenu>
          );
        })}
```
In the expanded list, find where `<WorkspaceRow ... />` is rendered and pass `status={aggregateStatus(layouts[ws.id]?.sessions ?? [])}` instead of the old `waiting={...}` prop. (Keep `sessionCount={ws.sessionCount}` as-is.)

- [ ] **Step 3: `CommandPaletteWorkspaceItem.tsx`**

Update the `StatusDot` line (`:32`):
```typescript
      <StatusDot status={item.running ? "working" : "idle"} />
```

- [ ] **Step 4: Verify typecheck + full test**

Run: `pnpm --filter @atelier/desktop exec tsc --noEmit`
Expected: clean across the package.
Run: `pnpm --filter @atelier/desktop test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/WorkspaceRow.tsx apps/desktop/src/components/Sidebar.tsx apps/desktop/src/components/molecules/CommandPaletteWorkspaceItem.tsx
git commit -m "feat: Sidebar shows aggregated per-workspace agent status (#1)"
```

---

### Task 10: Full verification + docs

**Files:**
- Modify: `docs/architecture.md` (state-flow / status section, if present)

- [ ] **Step 1: Full gate**

Run: `pnpm -r typecheck && pnpm -r test`
Expected: all packages clean (desktop, backend, shared).

- [ ] **Step 2: Manual smoke (dev loop)**

Run: `pnpm tauri:dev` from `apps/desktop/`. Launch an agent workspace. Confirm: dot is green (`working`) while it runs; amber pulse on a `[y/n]` prompt (`blocked`); blue (`done`) ~1.2 s after output stops; grey (`idle`) after clicking the pane; Sidebar row reflects the highest-attention session. (Manual — not part of CI.)

- [ ] **Step 3: Update architecture doc**

In `docs/architecture.md`, update the state-flow / status description to the new `blocked/working/done/idle/exited` model, `applySessionEvent`, and `aggregateStatus`. (If no status section exists, add a short one near the PTY lifecycle.)

- [ ] **Step 4: Commit**

```bash
git add docs/architecture.md
git commit -m "docs: agent status model in architecture.md (#1)"
```

---

## Self-review notes

- **Spec coverage:** state model (Task 1, 7, 8), hybrid done-detection (Task 2 pattern + Task 4 timer), blocked reuse (Task 4), submitted/working (Task 4), focused→idle seen (Task 6), shell short-circuit (Task 1 reducer), aggregation priority (Task 1, 9), all UI surfaces (Tasks 7–9), tests (every task), docs (Task 10). No gaps.
- **Type consistency:** `SessionStatus`/`SessionEvent`/`reduceStatus`/`aggregateStatus` names identical across Tasks 1, 3, 4, 7, 8, 9. Event set `started|blocked|done|submitted|focused|exited` is consistent (no stray `working` event).
- **Known soft spot:** `isIdlePrompt`'s `? for shortcuts` heuristic is version-sensitive — intentionally optional; quiescence covers `done` regardless (documented in Task 2).
