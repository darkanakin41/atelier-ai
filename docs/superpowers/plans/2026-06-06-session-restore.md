# Session Restore on Launch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a restart, opening a workspace restores its previous pane layout (count, names, order, split direction, active pane) and relaunches its agents fresh — lazily, on open, with no boot-time process storm.

**Architecture:** A per-workspace status-free **blueprint** is persisted locally. `load()` reads blueprints into an in-memory `restorable` map but mounts nothing; `open(wsId)` rehydrates that workspace's panes (fresh session ids) once and consumes the blueprint. Pure `toBlueprint`/`rehydrate` helpers live in `lib/sessionRestore.ts`; the wiring is in `store/workspaces.ts`.

**Tech Stack:** Zustand + tauri-plugin-store (`LazyStore`), TypeScript, Vitest. Desktop package only. No backend, no Rust.

**Spec:** `docs/superpowers/specs/2026-06-06-session-restore-design.md`

---

## File structure

| File | Responsibility | Action |
|---|---|---|
| `apps/desktop/src/lib/sessionRestore.ts` | `RestorableLayout` type + pure `toBlueprint` / `rehydrate` | Create |
| `apps/desktop/src/lib/sessionRestore.test.ts` | branch tests for the helpers | Create |
| `apps/desktop/src/store/workspaces.ts` | `restorable` state, `saved-sessions` persistence, `load` (+migration), `open` rehydrate, `remove` prune, swap `persistLayouts`→`persistSessions` | Modify |
| `apps/desktop/src/store/workspaces.test.ts` | restore/persist store tests | Modify |
| `docs/architecture.md` | note the restore flow | Modify |

`Session`, `WorkspaceLayout`, `SplitDirection` are already exported from `store/workspaces.ts`; the helpers import them **type-only** (erased — no runtime cycle).

---

### Task 1: Pure helpers — `lib/sessionRestore.ts`

**Files:**
- Create: `apps/desktop/src/lib/sessionRestore.ts`
- Test: `apps/desktop/src/lib/sessionRestore.test.ts`

- [ ] **Step 1: Write the failing tests**

```typescript
import { describe, it, expect } from "vitest";
import { toBlueprint, rehydrate, type RestorableLayout } from "./sessionRestore";
import type { WorkspaceLayout } from "@/store/workspaces";

const layout = (sessions: { sessionId: string; kind: "agent" | "terminal"; name?: string }[], activeSessionId = "", direction: "horizontal" | "vertical" = "horizontal"): WorkspaceLayout =>
  ({ sessions: sessions.map((s) => ({ ...s, status: "working" as const })), direction, activeSessionId });

describe("toBlueprint", () => {
  it("captures kind/name/order, direction, and the active index", () => {
    const l = layout(
      [{ sessionId: "a", kind: "agent", name: "build" }, { sessionId: "b", kind: "terminal" }],
      "b",
      "vertical",
    );
    expect(toBlueprint(l)).toEqual({
      sessions: [{ kind: "agent", name: "build" }, { kind: "terminal", name: undefined }],
      direction: "vertical",
      activeIndex: 1,
    });
  });
  it("activeIndex is -1 when the active id is not found", () => {
    expect(toBlueprint(layout([{ sessionId: "a", kind: "agent" }], "missing")).activeIndex).toBe(-1);
  });
});

describe("rehydrate", () => {
  const bp: RestorableLayout = {
    sessions: [{ kind: "agent", name: "build" }, { kind: "terminal" }],
    direction: "vertical",
    activeIndex: 1,
  };
  it("creates fresh working sessions preserving kind/name/order", () => {
    const { sessions } = rehydrate(bp);
    expect(sessions.map((s) => ({ kind: s.kind, name: s.name, status: s.status, epoch: s.epoch }))).toEqual([
      { kind: "agent", name: "build", status: "working", epoch: 0 },
      { kind: "terminal", name: undefined, status: "working", epoch: 0 },
    ]);
  });
  it("mints unique session ids", () => {
    const { sessions } = rehydrate(bp);
    expect(sessions[0].sessionId).not.toBe(sessions[1].sessionId);
    expect(sessions[0].sessionId).toBeTruthy();
  });
  it("activeSessionId maps to the session at activeIndex", () => {
    const { sessions, activeSessionId } = rehydrate(bp);
    expect(activeSessionId).toBe(sessions[1].sessionId);
  });
  it("activeSessionId is empty when activeIndex is -1 or out of range", () => {
    expect(rehydrate({ ...bp, activeIndex: -1 }).activeSessionId).toBe("");
    expect(rehydrate({ ...bp, activeIndex: 9 }).activeSessionId).toBe("");
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @atelier/desktop test sessionRestore --run`
Expected: FAIL — `Cannot find module './sessionRestore'`.

- [ ] **Step 3: Write the implementation**

```typescript
import type { Session, WorkspaceLayout, SplitDirection } from "@/store/workspaces";

export type RestorableLayout = {
  sessions: { kind: Session["kind"]; name?: string }[];
  direction: SplitDirection;
  activeIndex: number;
};

export function toBlueprint(layout: WorkspaceLayout): RestorableLayout {
  return {
    sessions: layout.sessions.map((s) => ({ kind: s.kind, name: s.name })),
    direction: layout.direction,
    activeIndex: layout.sessions.findIndex((s) => s.sessionId === layout.activeSessionId),
  };
}

export function rehydrate(bp: RestorableLayout): { sessions: Session[]; activeSessionId: string } {
  const sessions: Session[] = bp.sessions.map((s) => ({
    sessionId: crypto.randomUUID(),
    kind: s.kind,
    status: "working",
    name: s.name,
    epoch: 0,
  }));
  const i = bp.activeIndex;
  const activeSessionId = i >= 0 && i < sessions.length ? sessions[i].sessionId : "";
  return { sessions, activeSessionId };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @atelier/desktop test sessionRestore --run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/sessionRestore.ts apps/desktop/src/lib/sessionRestore.test.ts
git commit -m "feat: session blueprint helpers (toBlueprint/rehydrate) (#6)"
```

---

### Task 2: Store — `restorable` state, `saved-sessions` persistence, `load` + migration

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts`
- Test: `apps/desktop/src/store/workspaces.test.ts`

This task adds the persistence + load half. `open`/`remove`/mutation wiring comes in Task 3 — so after this task the store reads blueprints but doesn't yet rehydrate them.

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/store/workspaces.test.ts` (mirror the file's existing `LazyStore` mock idiom — it exposes a backing map / `mockGet`/`mockSet`; reuse it). The goal: after `load()`, a saved blueprint lands in `restorable` and the live layout has no sessions.

```typescript
it("load() reads saved-sessions into restorable without mounting sessions", async () => {
  seedStore({
    workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
    "saved-sessions": { w1: { sessions: [{ kind: "agent", name: "build" }], direction: "vertical", activeIndex: 0 } },
  });
  await useWorkspaces.getState().load();
  const s = useWorkspaces.getState();
  expect(s.restorable.w1).toEqual({ sessions: [{ kind: "agent", name: "build" }], direction: "vertical", activeIndex: 0 });
  expect(s.layouts.w1.sessions).toEqual([]);
  expect(s.layouts.w1.direction).toBe("vertical");
});

it("load() migrates a legacy workspace-layouts blueprint when saved-sessions is absent", async () => {
  seedStore({
    workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
    "workspace-layouts": { w1: { sessions: [{ sessionId: "x", kind: "agent", status: "blocked" }], direction: "horizontal", activeSessionId: "x" } },
  });
  await useWorkspaces.getState().load();
  expect(useWorkspaces.getState().restorable.w1).toEqual({ sessions: [{ kind: "agent", name: undefined }], direction: "horizontal", activeIndex: 0 });
});
```

> `seedStore(obj)` = prime the mocked store's backing map with these keys before `load()`. If the existing test file primes the mock differently (e.g. `mockGet.mockImplementation`), use that mechanism — the assertions on `restorable`/`layouts` are what matter. The `load()` backend call is already mocked/try-caught in the existing suite.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @atelier/desktop test workspaces --run`
Expected: FAIL — `restorable` is undefined.

- [ ] **Step 3: Edit the store**

1. Add the import:
```typescript
import { toBlueprint, rehydrate, type RestorableLayout } from "@/lib/sessionRestore";
```

2. Add the key (next to the other `*_KEY` consts):
```typescript
const SAVED_KEY = "saved-sessions";
```

3. Add `restorable` to the `State` type (after `layouts`):
```typescript
  restorable: Record<string, RestorableLayout>;
```

4. Add a `persistSessions` helper (next to `persistLayouts` — keep `persistLayouts` for now; Task 3 removes its callers):
```typescript
async function persistSessions(
  layouts: Record<string, WorkspaceLayout>,
  restorable: Record<string, RestorableLayout>,
) {
  const saved: Record<string, RestorableLayout> = {};
  for (const id of new Set([...Object.keys(layouts), ...Object.keys(restorable)])) {
    saved[id] = restorable[id] ?? toBlueprint(layouts[id]);
  }
  await store.set(SAVED_KEY, saved);
  await store.save();
}

function deriveLegacyBlueprints(
  legacy: Record<string, WorkspaceLayout> | undefined,
): Record<string, RestorableLayout> {
  if (!legacy) return {};
  const out: Record<string, RestorableLayout> = {};
  for (const [id, layout] of Object.entries(legacy)) out[id] = toBlueprint(layout);
  return out;
}
```

5. Initialise `restorable: {}` in the store creator (next to `layouts: {}`).

6. Rewrite the layout-loading section of `load()`. Replace the current block that reads `savedLayouts` from `LAYOUTS_KEY` and builds empty-session `layouts` with:
```typescript
    const savedSessions =
      (await store.get<Record<string, RestorableLayout>>(SAVED_KEY)) ??
      deriveLegacyBlueprints(await store.get<Record<string, WorkspaceLayout>>(LAYOUTS_KEY));

    const layouts: Record<string, WorkspaceLayout> = {};
    const restorable: Record<string, RestorableLayout> = {};
    for (const [id, bp] of Object.entries(savedSessions)) {
      if (cached.some((w) => w.id === id)) {
        restorable[id] = bp;
        layouts[id] = { sessions: [], direction: bp.direction, activeSessionId: "" };
      }
    }
```
and update the `set(...)` that follows to include `restorable`:
```typescript
    set({ workspaces: cached, history, layouts, restorable, loaded: true, pendingSync: pending });
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @atelier/desktop test workspaces --run`
Expected: the two new tests PASS. (Other tests may still pass since `persistLayouts` is untouched this task.)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat: load session blueprints into restorable + legacy migration (#6)"
```

---

### Task 3: Store — `open` rehydrate, `remove` prune, wire `persistSessions`

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts`
- Test: `apps/desktop/src/store/workspaces.test.ts`

- [ ] **Step 1: Write the failing tests**

```typescript
it("open() rehydrates the workspace's blueprint once and consumes it", async () => {
  seedStore({
    workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
    "saved-sessions": { w1: { sessions: [{ kind: "agent", name: "build" }, { kind: "terminal" }], direction: "vertical", activeIndex: 1 } },
  });
  await useWorkspaces.getState().load();
  useWorkspaces.getState().open("w1");
  const s = useWorkspaces.getState();
  expect(s.layouts.w1.sessions).toHaveLength(2);
  expect(s.layouts.w1.sessions[0].status).toBe("working");
  expect(s.layouts.w1.sessions[0].name).toBe("build");
  expect(s.layouts.w1.direction).toBe("vertical");
  expect(s.layouts.w1.activeSessionId).toBe(s.layouts.w1.sessions[1].sessionId);
  expect(s.restorable.w1).toBeUndefined(); // consumed
  expect(s.workspaces.find((w) => w.id === "w1")!.sessionCount).toBe(2);
});

it("a second open() in the same session does not duplicate panes", async () => {
  seedStore({
    workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
    "saved-sessions": { w1: { sessions: [{ kind: "agent" }], direction: "horizontal", activeIndex: 0 } },
  });
  await useWorkspaces.getState().load();
  useWorkspaces.getState().open("w1");
  useWorkspaces.getState().open("w1");
  expect(useWorkspaces.getState().layouts.w1.sessions).toHaveLength(1);
});

it("persistSessions keeps an un-opened workspace's blueprint intact", async () => {
  seedStore({
    workspaces: [
      { id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 },
      { id: "w2", name: "W2", folder: "/w2", agentId: "claude", createdAt: 1, sessionCount: 0 },
    ],
    "saved-sessions": {
      w1: { sessions: [{ kind: "agent" }], direction: "horizontal", activeIndex: 0 },
      w2: { sessions: [{ kind: "agent", name: "keep" }], direction: "vertical", activeIndex: 0 },
    },
  });
  await useWorkspaces.getState().load();
  useWorkspaces.getState().open("w1"); // opens w1 only; w2 untouched
  // open() persists; the saved-sessions written must still carry w2's original blueprint
  const written = lastSavedSessions(); // read what was written to the SAVED_KEY in the mock
  expect(written.w2).toEqual({ sessions: [{ kind: "agent", name: "keep" }], direction: "vertical", activeIndex: 0 });
});
```

> `lastSavedSessions()` = read the most recent value written to the `saved-sessions` key in the mocked store (e.g. the backing map's `get("saved-sessions")`, or the last `mockSet` call arg where key === "saved-sessions"). Use whatever the file's mock exposes.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @atelier/desktop test workspaces --run`
Expected: FAIL — `open` doesn't rehydrate yet (sessions empty after open).

- [ ] **Step 3: Edit the store**

**Rewrite `open(id)`** to rehydrate from `restorable` and persist via `persistSessions`:
```typescript
  open: (id) => {
    const s = get();
    const ws = s.workspaces.find((w) => w.id === id);
    if (!ws) return;
    const now = Date.now();
    const history = upsertHistory(s.history, { ...ws, lastOpenedAt: now });
    let workspaces = s.workspaces.map((w) => (w.id === id ? { ...w, lastOpenedAt: now } : w));

    let layout: WorkspaceLayout =
      s.layouts[id] ?? { sessions: [], direction: "horizontal", activeSessionId: "" };
    let restorable = s.restorable;

    if (s.restorable[id] && layout.sessions.length === 0) {
      const bp = s.restorable[id];
      const { sessions, activeSessionId } = rehydrate(bp);
      layout = { sessions, direction: bp.direction, activeSessionId };
      const { [id]: _consumed, ...rest } = s.restorable;
      restorable = rest;
      workspaces = workspaces.map((w) => (w.id === id ? { ...w, sessionCount: sessions.length } : w));
    }

    const layouts = { ...s.layouts, [id]: layout };
    set({ activeId: id, workspaces, history, layouts, restorable });
    void persistHistory(history);
    void persistCache(workspaces);
    void persistSessions(layouts, restorable);
  },
```

**Replace every `persistLayouts(...)` call with `persistSessions(...)`.** The callers (`addSessionOfKind`, `closeSession`, `renameSession`, `remove`) currently call `void persistLayouts(nextLayouts)` (or `await persistLayouts(remainingLayouts)`). Change each to pass `(layouts, restorable)`:
- In `addSessionOfKind` (module-level fn): it has `set` but not `get`. It already captures `nextLayouts`; change the persist to `void persistSessions(nextLayouts, useWorkspaces.getState().restorable)`. (Import-free: `useWorkspaces` is defined in this file.)
- In `closeSession`: `if (nextLayouts) void persistSessions(nextLayouts, get().restorable);`
- In `renameSession`: `if (nextLayouts) void persistSessions(nextLayouts, get().restorable);`
- In `remove`: replace `await persistLayouts(remainingLayouts)` with pruning `restorable` too and persisting:
```typescript
    const { [id]: _r, ...remainingRestorable } = get().restorable;
    set({ workspaces: next, layouts: remainingLayouts, restorable: remainingRestorable, activeId, pendingSync: pending });
    await persistCache(next);
    await persistSessions(remainingLayouts, remainingRestorable);
    await persistPending(pending);
```
  (Replace the existing `set({...})`/`persistLayouts` lines in `remove` accordingly.)

**Add persistence to `setDirection` and `reorderSessions`** (they currently `set` without persisting — needed so direction/order land in the blueprint). At the end of each, after computing the new layouts, persist. Simplest: have them capture `nextLayouts` and add `void persistSessions(nextLayouts, get().restorable);`. For example `setDirection`:
```typescript
  setDirection: (workspaceId, direction) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, direction } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },
```
and `reorderSessions` likewise (capture `nextLayouts`, persist after).

**Delete the now-unused `persistLayouts` function** (no callers remain). Leave `LAYOUTS_KEY` in place (still read by the migration in `load`).

> Note: `focusSession` intentionally does **not** persist — it fires on every pane click; the active pane is captured by the next structural mutation instead, avoiding per-click disk writes.

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @atelier/desktop test workspaces --run`
Expected: PASS. Update any pre-existing test that asserted the old `persistLayouts`/`workspace-layouts` write behavior to the new `persistSessions`/`saved-sessions` shape (do not weaken assertions — translate them).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat: rehydrate panes on open; persist blueprints; prune on remove (#6)"
```

---

### Task 4: Full verification + docs

**Files:**
- Modify: `docs/architecture.md`

- [ ] **Step 1: Full gate**

Run: `pnpm -r typecheck && pnpm -r test`
Expected: all packages clean/green.

- [ ] **Step 2: Manual smoke (dev loop)**

Run `pnpm tauri:dev` from `apps/desktop/`. Open a workspace, add a second session, rename one, set a vertical split. Quit the app, relaunch. Confirm: boot lands on the launcher (nothing running); opening that workspace restores two panes with the names/order/split and launches the agents fresh; opening it again doesn't duplicate. (Manual — not CI.)

- [ ] **Step 3: Update architecture doc**

In `docs/architecture.md`, under the **State and key flow** / PTY lifecycle area, add a short paragraph: workspace pane arrangements persist as status-free **blueprints** under `saved-sessions`; `load()` reads them into an in-memory `restorable` map (nothing mounts at boot — launcher shows); `open(wsId)` rehydrates the blueprint once (fresh session ids, `status: working`, agents relaunch) and consumes it; `persistSessions` writes `restorable[id] ?? toBlueprint(live[id])` so un-opened workspaces keep their saved blueprint. Pure helpers in `lib/sessionRestore.ts`.

- [ ] **Step 4: Commit**

```bash
git add docs/architecture.md
git commit -m "docs: session restore flow in architecture.md (#6)"
```

---

## Self-review notes

- **Spec coverage:** blueprint model + helpers (Task 1), `restorable` state + persistence + `load` + migration (Task 2), lazy rehydrate on `open` + consume + prune on `remove` + blueprint-keeps-unopened persistence + direction/order capture (Task 3), tests (Tasks 1–3), docs (Task 4). Launcher-first is inherent (no auto-open added). No gaps.
- **Type consistency:** `RestorableLayout` defined once in Task 1, imported in Tasks 2–3. `toBlueprint(layout)` / `rehydrate(bp) → { sessions, activeSessionId }` signatures consistent across tasks. `persistSessions(layouts, restorable)` and `SAVED_KEY = "saved-sessions"` consistent.
- **Known soft spots:** the `seedStore`/`lastSavedSessions` test helpers must be adapted to the existing `workspaces.test.ts` mock idiom (called out inline). `focusSession` non-persistence is an intentional KISS tradeoff (active pane captured on next structural change), documented in Task 3.
