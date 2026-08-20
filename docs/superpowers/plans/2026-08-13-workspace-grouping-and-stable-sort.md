# Workspace Grouping and Stable Sort Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the sidebar's recency-based sort with a stable alphabetical order, and add a two-level auto-derived group (machine → project) with a per-workspace manual override, so a user with many workspaces across machines/projects gets a stable, browsable list instead of one flat, reshuffling one.

**Architecture:** A pure grouping function (`lib/workspaceGroups.ts`) buckets workspaces by pin status, then by manual override or auto-derived machine/project, reusing the existing `sortWorkspaces` comparator (now alphabetical-tiebreak) for ordering within every leaf list. `Sidebar.tsx` renders the result as nested collapsible sections; collapse state is local component state, not persisted. A new `groupOverride` field on `Workspace` (local-only, same treatment as `pinned`/`muted`) drives the manual override, set via a new dialog reachable from the existing workspace context menu.

**Tech Stack:** React 18 + TypeScript, Zustand (`store/workspaces.ts`, `store/machines.ts`), Vitest + Testing Library, Tauri `plugin-store` for local persistence.

## Global Constraints

- `groupOverride` is local-only: never added to `toBackendPatch` (`apps/desktop/src/store/workspaces.ts:268`), never synced to the backend — same treatment as `pinned`/`muted`.
- Collapse state for group/project headers is plain component state (`useState`), not persisted to `LazyStore` — resets to fully expanded on every app launch.
- When the sidebar's filter box has text, render the existing flat filtered list with no group headers at all — grouping is a browsing aid, not a search aid.
- The collapsed icon-rail sidebar (`Sidebar.tsx`'s `collapsed` prop branch) is unaffected by this plan — no labels fit there, it keeps using the flat `sortWorkspaces` list.

---

### Task 1: Alphabetical sort tiebreak

**Files:**
- Modify: `apps/desktop/src/lib/workspaceSort.ts:15-26`
- Test: `apps/desktop/src/lib/workspaceSort.test.ts:35-41`

**Interfaces:**
- Consumes: nothing new.
- Produces: `sortWorkspaces` (unchanged signature) now tiebreaks by `a.name.localeCompare(b.name)` instead of recency. `Sidebar.tsx`'s existing call site and `Workspace.lastOpenedAt` are otherwise untouched.

- [ ] **Step 1: Replace the recency-tiebreak test with an alphabetical one**

In `apps/desktop/src/lib/workspaceSort.test.ts`, replace the test at lines 35-41 (`"falls back to lastOpenedAt (or createdAt) recency within the same status tier"`) with:

```ts
  it("falls back to alphabetical name order within the same status tier", () => {
    const zebra = makeWs({ id: "zebra-ws", name: "Zebra", lastOpenedAt: 100 });
    const apple = makeWs({ id: "apple-ws", name: "Apple", lastOpenedAt: 1 });
    const result = sortWorkspaces([zebra, apple], () => "idle");
    expect(result.map((w) => w.id)).toEqual(["apple-ws", "zebra-ws"]);
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter atelier-desktop test workspaceSort -- -t "alphabetical name order"`
Expected: FAIL — the old implementation orders `zebra-ws` (lastOpenedAt 100) before `apple-ws` (lastOpenedAt 1), so the assertion mismatches.

- [ ] **Step 3: Change the comparator**

In `apps/desktop/src/lib/workspaceSort.ts`, replace line 24:

```ts
    return (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt);
```

with:

```ts
    return a.name.localeCompare(b.name);
```

Also update the comment on lines 13-14 (`"...then recency."`) to read `"...then alphabetically by name."`.

- [ ] **Step 4: Run the full workspaceSort test file to verify it passes**

Run: `pnpm --filter atelier-desktop test workspaceSort`
Expected: PASS, all tests in the file green.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/workspaceSort.ts apps/desktop/src/lib/workspaceSort.test.ts
git commit -m "fix(sidebar): sort workspaces alphabetically instead of by recency"
```

---

### Task 2: `groupOverride` field and `setGroupOverride` action

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts` (type `Workspace` — add field near line 97; `Actions`-equivalent type near line 209; new action near line 802)
- Test: `apps/desktop/src/store/workspaces.test.ts` (new `describe` block after the `toggleMute` block, around line 711)

**Interfaces:**
- Consumes: `persistCache` (`apps/desktop/src/store/workspaces.ts:278`), the existing `get`/`set` Zustand pattern used by `togglePin`/`toggleMute`.
- Produces: `Workspace.groupOverride?: string` and `setGroupOverride(id: string, group: string | undefined): Promise<void>` on the `useWorkspaces` store — consumed by Task 3 (`lib/workspaceGroups.ts` reads the field) and Task 6 (`WorkspaceGroupDialog` calls the action).

- [ ] **Step 1: Write the failing test**

In `apps/desktop/src/store/workspaces.test.ts`, add after the `toggleMute` `describe` block (after line 711's closing, i.e. right before the next section — insert as its own new block):

```ts
// --- setGroupOverride() ---

describe("useWorkspaces.setGroupOverride", () => {
  it("sets a group override locally without calling backend", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().setGroupOverride("ws-1", "Personal");

    expect(useWorkspaces.getState().workspaces[0].groupOverride).toBe("Personal");
    expect(mockClient.updateWorkspace).not.toHaveBeenCalled();
    expect(mockClient.createWorkspace).not.toHaveBeenCalled();
  });

  it("persists the updated workspaces to the local cache", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().setGroupOverride("ws-1", "Personal");

    expect(mockSet).toHaveBeenCalledWith("workspaces", [{ ...ws, groupOverride: "Personal" }]);
  });

  it("trims whitespace from the given value", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().setGroupOverride("ws-1", "  Personal  ");

    expect(useWorkspaces.getState().workspaces[0].groupOverride).toBe("Personal");
  });

  it("clears the override when given empty or whitespace-only input", async () => {
    const ws = makeWs({ id: "ws-1", groupOverride: "Personal" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().setGroupOverride("ws-1", "   ");

    expect(useWorkspaces.getState().workspaces[0].groupOverride).toBeUndefined();
  });

  it("leaves other workspaces untouched", async () => {
    const ws1 = makeWs({ id: "ws-1" });
    const ws2 = makeWs({ id: "ws-2" });
    useWorkspaces.setState({ workspaces: [ws1, ws2] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().setGroupOverride("ws-1", "Personal");

    expect(useWorkspaces.getState().workspaces.find((w) => w.id === "ws-2")?.groupOverride).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter atelier-desktop test workspaces.test -- -t "setGroupOverride"`
Expected: FAIL — `useWorkspaces.getState().setGroupOverride` is not a function (the store has no such action yet).

- [ ] **Step 3: Add the field to the `Workspace` type**

In `apps/desktop/src/store/workspaces.ts`, right after the `muted?: boolean;` field and its comment (immediately before `accountId?: string;`, around line 97), add:

```ts
  // Local-only, like pinned/muted. Set via "Move to group…"; when present,
  // fully replaces the auto-derived machine/project grouping for this
  // workspace with a single flat group named by this value. Not synced to
  // the backend.
  groupOverride?: string;
```

- [ ] **Step 4: Add the action to the store's action-type declarations**

Immediately after `toggleMute: (id: string) => Promise<void>;` (around line 209), add:

```ts
  setGroupOverride: (id: string, group: string | undefined) => Promise<void>;
```

- [ ] **Step 5: Implement the action**

Immediately after `toggleMute: (id) => toggleFlag(get, set, id, "muted"),` (around line 802), add:

```ts

  setGroupOverride: async (id, group) => {
    const trimmed = group?.trim();
    const next = get().workspaces.map((w) =>
      w.id === id ? { ...w, groupOverride: trimmed || undefined } : w,
    );
    set({ workspaces: next });
    await persistCache(next);
  },
```

- [ ] **Step 6: Run the test to verify it passes**

Run: `pnpm --filter atelier-desktop test workspaces.test -- -t "setGroupOverride"`
Expected: PASS, all 5 new assertions green.

- [ ] **Step 7: Run the full workspaces test file to check for regressions**

Run: `pnpm --filter atelier-desktop test workspaces.test`
Expected: PASS, no other test broken.

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(workspaces): add local-only groupOverride field and setGroupOverride action"
```

---

### Task 3: Grouping logic — `lib/workspaceGroups.ts`

**Files:**
- Create: `apps/desktop/src/lib/workspaceGroups.ts`
- Create: `apps/desktop/src/lib/workspaceGroups.test.ts`

**Interfaces:**
- Consumes: `Workspace` (`@/store/workspaces`, with `groupOverride` from Task 2), `Machine` (`@atelier/shared`), `SessionStatus` (`@/lib/sessionStatus`), `sortWorkspaces` (`@/lib/workspaceSort`, Task 1's alphabetical tiebreak).
- Produces: `WorkspaceGroup` type and `groupWorkspaces(workspaces: Workspace[], machines: Machine[], statusOf: (ws: Workspace) => SessionStatus): { pinned: Workspace[]; groups: WorkspaceGroup[] }` — consumed by Task 5 (`Sidebar.tsx`).

- [ ] **Step 1: Write the failing test file**

Create `apps/desktop/src/lib/workspaceGroups.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { groupWorkspaces } from "@/lib/workspaceGroups";
import type { Workspace } from "@/store/workspaces";
import type { Machine } from "@atelier/shared";

function makeWs(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: crypto.randomUUID(),
    type: "workbench",
    name: "Project",
    folder: "/home/user/project",
    agentId: "claude",
    createdAt: 0,
    sessionCount: 0,
    ...overrides,
  };
}

function makeMachine(overrides: Partial<Machine> = {}): Machine {
  return {
    id: crypto.randomUUID(),
    name: "Work Laptop",
    hostname: "work-laptop",
    pairedAt: new Date(0).toISOString(),
    online: true,
    ...overrides,
  };
}

const idle = () => "idle" as const;

describe("groupWorkspaces", () => {
  it("excludes pinned workspaces from groups and returns them separately, alphabetically sorted", () => {
    const a = makeWs({ id: "a", name: "Bravo", pinned: true });
    const b = makeWs({ id: "b", name: "Alpha", pinned: true });
    const { pinned, groups } = groupWorkspaces([a, b], [], idle);
    expect(pinned.map((w) => w.id)).toEqual(["b", "a"]);
    expect(groups).toEqual([]);
  });

  it("groups by machine name when homeMachineId matches a known machine", () => {
    const machine = makeMachine({ id: "m1", name: "Personal Desktop" });
    const ws = makeWs({ homeMachineId: "m1", folder: "/home/me/repo" });
    const { groups } = groupWorkspaces([ws], [machine], idle);
    expect(groups).toEqual([
      {
        kind: "machine",
        key: "machine:Personal Desktop",
        label: "Personal Desktop",
        projects: [{ key: "machine:Personal Desktop:repo", label: "repo", workspaces: [ws] }],
      },
    ]);
  });

  it('falls back to "This machine" when homeMachineId is missing or unknown', () => {
    const ws1 = makeWs({ id: "no-home", folder: "/home/me/repo" });
    const ws2 = makeWs({ id: "unknown-home", homeMachineId: "does-not-exist", folder: "/home/me/repo" });
    const { groups } = groupWorkspaces([ws1, ws2], [], idle);
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("This machine");
  });

  it("derives the project label from the folder's last path segment, for both / and \\ separators", () => {
    const unixWs = makeWs({ id: "unix", folder: "/home/me/atelier-ai" });
    const winWs = makeWs({ id: "win", folder: "C:\\Users\\me\\atelier-ai" });
    const { groups } = groupWorkspaces([unixWs, winWs], [], idle);
    expect(groups[0].kind).toBe("machine");
    if (groups[0].kind !== "machine") throw new Error("expected machine group");
    expect(groups[0].projects.map((p) => p.label)).toEqual(["atelier-ai"]);
    expect(groups[0].projects[0].workspaces.map((w) => w.id).sort()).toEqual(["unix", "win"]);
  });

  it("strips a trailing separator before deriving the project label", () => {
    const ws = makeWs({ folder: "/home/me/atelier-ai/" });
    const { groups } = groupWorkspaces([ws], [], idle);
    if (groups[0].kind !== "machine") throw new Error("expected machine group");
    expect(groups[0].projects[0].label).toBe("atelier-ai");
  });

  it('groups board workspaces (empty folder) under a "Boards" project', () => {
    const board = makeWs({ type: "board", folder: "" });
    const { groups } = groupWorkspaces([board], [], idle);
    if (groups[0].kind !== "machine") throw new Error("expected machine group");
    expect(groups[0].projects[0].label).toBe("Boards");
  });

  it("pulls a workspace with groupOverride out of the machine/project hierarchy into a flat override group", () => {
    const ws = makeWs({ groupOverride: "Personal", homeMachineId: "m1", folder: "/home/me/repo" });
    const { groups } = groupWorkspaces([ws], [makeMachine({ id: "m1" })], idle);
    expect(groups).toEqual([{ kind: "override", key: "override:Personal", label: "Personal", workspaces: [ws] }]);
  });

  it("sorts override and machine groups together alphabetically by label", () => {
    const override = makeWs({ id: "ov", groupOverride: "Zeta" });
    const machineWs = makeWs({ id: "mach", homeMachineId: "m1", folder: "/repo" });
    const { groups } = groupWorkspaces([override, machineWs], [makeMachine({ id: "m1", name: "Alpha Machine" })], idle);
    expect(groups.map((g) => g.label)).toEqual(["Alpha Machine", "Zeta"]);
  });

  it("sorts projects within a machine group alphabetically by label", () => {
    const wsZ = makeWs({ id: "z", folder: "/home/me/zeta" });
    const wsA = makeWs({ id: "a", folder: "/home/me/alpha" });
    const { groups } = groupWorkspaces([wsZ, wsA], [], idle);
    if (groups[0].kind !== "machine") throw new Error("expected machine group");
    expect(groups[0].projects.map((p) => p.label)).toEqual(["alpha", "zeta"]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter atelier-desktop test workspaceGroups`
Expected: FAIL — `Cannot find module '@/lib/workspaceGroups'` (file doesn't exist yet).

- [ ] **Step 3: Implement `lib/workspaceGroups.ts`**

Create `apps/desktop/src/lib/workspaceGroups.ts`:

```ts
import type { Machine } from "@atelier/shared";
import type { Workspace } from "@/store/workspaces";
import type { SessionStatus } from "@/lib/sessionStatus";
import { sortWorkspaces } from "@/lib/workspaceSort";

export type WorkspaceGroup =
  | { kind: "override"; key: string; label: string; workspaces: Workspace[] }
  | {
      kind: "machine";
      key: string;
      label: string;
      projects: { key: string; label: string; workspaces: Workspace[] }[];
    };

// Board workspaces (and any legacy workspace with no folder) have no
// meaningful path to derive a project name from.
function projectLabel(folder: string): string {
  if (!folder) return "Boards";
  const trimmed = folder.replace(/[/\\]+$/, "");
  const segments = trimmed.split(/[/\\]/);
  return segments[segments.length - 1] || "Boards";
}

// Buckets workspaces for the sidebar: pinned workspaces float to their own
// list (unchanged behavior, exempt from grouping); everything else is
// grouped either by its manual groupOverride (a flat top-level group) or,
// absent that, by machine (homeMachineId resolved via the paired-machines
// list, falling back to "This machine") then by project (the folder's last
// path segment). Leaf lists keep the existing sortWorkspaces order.
export function groupWorkspaces(
  workspaces: Workspace[],
  machines: Machine[],
  statusOf: (ws: Workspace) => SessionStatus,
): { pinned: Workspace[]; groups: WorkspaceGroup[] } {
  const pinned = sortWorkspaces(
    workspaces.filter((w) => w.pinned),
    statusOf,
  );
  const rest = workspaces.filter((w) => !w.pinned);

  const overrideBuckets = new Map<string, Workspace[]>();
  const machineBuckets = new Map<string, { machineLabel: string; projects: Map<string, Workspace[]> }>();

  for (const ws of rest) {
    if (ws.groupOverride) {
      const bucket = overrideBuckets.get(ws.groupOverride) ?? [];
      bucket.push(ws);
      overrideBuckets.set(ws.groupOverride, bucket);
      continue;
    }
    const machineLabel = machines.find((m) => m.id === ws.homeMachineId)?.name ?? "This machine";
    const machineKey = `machine:${machineLabel}`;
    const machineBucket = machineBuckets.get(machineKey) ?? { machineLabel, projects: new Map<string, Workspace[]>() };
    const project = projectLabel(ws.folder);
    const projectBucket = machineBucket.projects.get(project) ?? [];
    projectBucket.push(ws);
    machineBucket.projects.set(project, projectBucket);
    machineBuckets.set(machineKey, machineBucket);
  }

  const overrideGroups: WorkspaceGroup[] = [...overrideBuckets.entries()].map(([label, ws]) => ({
    kind: "override" as const,
    key: `override:${label}`,
    label,
    workspaces: sortWorkspaces(ws, statusOf),
  }));

  const machineGroups: WorkspaceGroup[] = [...machineBuckets.entries()].map(([key, { machineLabel, projects }]) => ({
    kind: "machine" as const,
    key,
    label: machineLabel,
    projects: [...projects.entries()]
      .map(([label, ws]) => ({ key: `${key}:${label}`, label, workspaces: sortWorkspaces(ws, statusOf) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  }));

  const groups = [...overrideGroups, ...machineGroups].sort((a, b) => a.label.localeCompare(b.label));

  return { pinned, groups };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter atelier-desktop test workspaceGroups`
Expected: PASS, all 9 tests green.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/workspaceGroups.ts apps/desktop/src/lib/workspaceGroups.test.ts
git commit -m "feat(sidebar): add pure grouping logic for machine/project/override buckets"
```

---

### Task 4: `WorkspaceGroupHeader` molecule

**Files:**
- Create: `apps/desktop/src/components/molecules/WorkspaceGroupHeader.tsx`
- Create: `apps/desktop/src/components/molecules/WorkspaceGroupHeader.test.tsx`

**Interfaces:**
- Consumes: `cn` (`@/lib/utils`), `lucide-react` icons.
- Produces: `WorkspaceGroupHeader(props: { label: string; count: number; collapsed: boolean; onToggle: () => void; nested?: boolean })` — consumed by Task 5 (`Sidebar.tsx`).

- [ ] **Step 1: Write the failing test file**

Create `apps/desktop/src/components/molecules/WorkspaceGroupHeader.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { WorkspaceGroupHeader } from "./WorkspaceGroupHeader";

describe("WorkspaceGroupHeader", () => {
  it("renders the label and count", () => {
    render(<WorkspaceGroupHeader label="Work Laptop" count={3} collapsed={false} onToggle={vi.fn()} />);
    expect(screen.getByText("Work Laptop")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("shows a chevron-down when expanded and a chevron-right when collapsed", () => {
    const { container, rerender } = render(
      <WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={vi.fn()} />,
    );
    expect(container.querySelector(".lucide-chevron-down")).toBeInTheDocument();
    expect(container.querySelector(".lucide-chevron-right")).not.toBeInTheDocument();

    rerender(<WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={true} onToggle={vi.fn()} />);
    expect(container.querySelector(".lucide-chevron-right")).toBeInTheDocument();
    expect(container.querySelector(".lucide-chevron-down")).not.toBeInTheDocument();
  });

  it("calls onToggle when clicked", () => {
    const onToggle = vi.fn();
    render(<WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={onToggle} />);
    fireEvent.click(screen.getByText("Work Laptop"));
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("applies deeper indent when nested is true", () => {
    const { container } = render(
      <WorkspaceGroupHeader label="atelier-ai" count={2} collapsed={false} onToggle={vi.fn()} nested />,
    );
    expect(container.querySelector("button")).toHaveClass("px-4");
  });

  it("applies the default indent when nested is not set", () => {
    const { container } = render(
      <WorkspaceGroupHeader label="Work Laptop" count={2} collapsed={false} onToggle={vi.fn()} />,
    );
    expect(container.querySelector("button")).toHaveClass("px-2");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter atelier-desktop test WorkspaceGroupHeader`
Expected: FAIL — `Cannot find module './WorkspaceGroupHeader'`.

- [ ] **Step 3: Implement the component**

Create `apps/desktop/src/components/molecules/WorkspaceGroupHeader.tsx`:

```tsx
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  nested?: boolean;
};

export function WorkspaceGroupHeader({ label, count, collapsed, onToggle, nested }: Props) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        "flex w-full items-center gap-1 rounded py-1 text-left font-mono text-[9px] font-medium tracking-[0.15em] text-muted-foreground/50 uppercase transition-colors hover:bg-muted/40 hover:text-foreground",
        nested ? "px-4" : "px-2",
      )}
    >
      {collapsed ? <ChevronRight className="size-3 shrink-0" /> : <ChevronDown className="size-3 shrink-0" />}
      <span className="truncate">{label}</span>
      <span className="ml-auto text-muted-foreground/40">{count}</span>
    </button>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter atelier-desktop test WorkspaceGroupHeader`
Expected: PASS, all 5 tests green.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/WorkspaceGroupHeader.tsx apps/desktop/src/components/molecules/WorkspaceGroupHeader.test.tsx
git commit -m "feat(sidebar): add collapsible WorkspaceGroupHeader molecule"
```

---

### Task 5: Grouped rendering in `Sidebar.tsx`

**Files:**
- Modify: `apps/desktop/src/components/Sidebar.tsx`
- Modify: `apps/desktop/src/components/Sidebar.test.tsx`

**Interfaces:**
- Consumes: `groupWorkspaces` + `WorkspaceGroup` (`@/lib/workspaceGroups`, Task 3), `WorkspaceGroupHeader` (`@/components/molecules/WorkspaceGroupHeader`, Task 4), `useMachines` (`@/store/machines`, existing store, already loaded app-wide via `useAppBootstrap`).
- Produces: no new exports — this is the leaf consumer of Tasks 1-4.

- [ ] **Step 1: Add a machines mock to the test file**

In `apps/desktop/src/components/Sidebar.test.tsx`, add this mock alongside the other `vi.mock` calls (after the `@/lib/paneTree` mock, around line 34):

```ts
const { mockMachines } = vi.hoisted(() => ({ mockMachines: [] as unknown[] }));

vi.mock("@/store/machines", () => ({
  useMachines: (sel: (s: { machines: unknown[] }) => unknown) => sel({ machines: mockMachines }),
}));
```

And reset it in `beforeEach` (alongside `mockChangelogEntries.length = 0;` around line 117):

```ts
  mockMachines.length = 0;
```

- [ ] **Step 2: Write the failing grouping tests**

Add a new `describe` block at the end of `apps/desktop/src/components/Sidebar.test.tsx` (the file already imports everything needed — `render`, `screen`, `fireEvent` is not yet imported, so add it to the existing `@testing-library/react` import on line 2):

```ts
import { render, screen, fireEvent } from "@testing-library/react";
```

Then append:

```ts
describe("Sidebar (expanded) grouping", () => {
  it("groups workspaces under a machine header and a nested project header", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", folder: "/home/me/atelier-ai" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(screen.getByText("This machine")).toBeInTheDocument();
    expect(screen.getByText("atelier-ai")).toBeInTheDocument();
  });

  it("renders pinned workspaces in their own section, outside any group header", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-pinned", pinned: true, folder: "/home/me/repo" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(propsForWorkspace("ws-pinned")).toBeTruthy();
    expect(screen.queryByText("repo")).not.toBeInTheDocument();
  });

  it("clicking a group header collapses its workspaces, clicking again expands them", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", folder: "/home/me/atelier-ai" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(propsForWorkspace("ws-1")).toBeTruthy();

    fireEvent.click(screen.getByText("This machine"));
    expect(screen.queryByText("atelier-ai")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("This machine"));
    expect(screen.getByText("atelier-ai")).toBeInTheDocument();
  });

  it("bypasses grouping and renders a flat list when the filter box has text", () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha" }),
      makeWorkspace({ id: "ws-2", name: "Beta", folder: "/home/me/beta" }),
    ];
    render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "alpha" } });
    expect(screen.queryByText("This machine")).not.toBeInTheDocument();
    expect(propsForWorkspace("ws-1")).toBeTruthy();
    expect(propsForWorkspace("ws-2")).toBeFalsy();
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `pnpm --filter atelier-desktop test Sidebar.test -- -t "grouping"`
Expected: FAIL — no group headers exist yet (text "This machine" not found), and the filter box only appears when `workspaces.length > 3` so this specific "flat list" test may also need at least 4 workspaces to hit the filter UI; check the failure output before Step 4 — if the filter input isn't rendered, that's expected pre-Step-4 too (the whole `describe` block should fail).

- [ ] **Step 4: Fix the filter test's precondition**

The filter input only renders when `workspaces.length > 3` (`Sidebar.tsx:188`). Update the "bypasses grouping" test from Step 2 to add two more workspaces so the count exceeds 3:

```ts
  it("bypasses grouping and renders a flat list when the filter box has text", () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha" }),
      makeWorkspace({ id: "ws-2", name: "Beta", folder: "/home/me/beta" }),
      makeWorkspace({ id: "ws-3", name: "Gamma", folder: "/home/me/gamma" }),
      makeWorkspace({ id: "ws-4", name: "Delta", folder: "/home/me/delta" }),
    ];
    render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "alpha" } });
    expect(screen.queryByText("This machine")).not.toBeInTheDocument();
    expect(propsForWorkspace("ws-1")).toBeTruthy();
    expect(propsForWorkspace("ws-2")).toBeFalsy();
  });
```

- [ ] **Step 5: Add imports to `Sidebar.tsx`**

In `apps/desktop/src/components/Sidebar.tsx`, add after the existing `import { sortWorkspaces, attentionSummary } from "@/lib/workspaceSort";` (line 18):

```ts
import { groupWorkspaces } from "@/lib/workspaceGroups";
import { useMachines } from "@/store/machines";
import { WorkspaceGroupHeader } from "@/components/molecules/WorkspaceGroupHeader";
```

- [ ] **Step 6: Read machines and add collapse state**

In `Sidebar.tsx`, after the existing `const [filter, setFilter] = useState("");` (line 54), add:

```ts
  const machines = useMachines((s) => s.machines);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  function toggleGroup(key: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
```

- [ ] **Step 7: Compute the grouped result**

After the existing `const sortedWorkspaces = useMemo(...)` and `const rollup = useMemo(...)` block (lines 69-70), add:

```ts
  const { pinned, groups } = useMemo(
    () => groupWorkspaces(workspaces, machines, statusOf),
    [workspaces, machines, sessionsById],
  );
```

- [ ] **Step 8: Extract the row-rendering helper**

Still inside the `Sidebar` function body (anywhere before the `return` for the expanded view is fine — place it right after the `toggleGroup` function from Step 6), add:

```ts
  function renderRow(ws: Workspace, i: number) {
    const sessions = sessionsById.get(ws.id) ?? [];
    const status = statusOf(ws);
    return (
      <WorkspaceRow
        key={ws.id}
        workspace={ws}
        active={ws.id === activeId}
        sessionCount={sessions.length}
        status={status}
        blockedCount={countByStatus(sessions, "blocked")}
        hasFlagged={sessions.some((s) => s.flagged)}
        hasExited={sessions.some((s) => s.status === "exited")}
        hasUnread={sessions.some((s) => s.unread)}
        style={{ animationDelay: `${i * 30}ms` }}
        onOpen={() => openWorkspace(ws.id)}
      />
    );
  }
```

- [ ] **Step 9: Replace the flat `<ul>` with grouped rendering**

Replace the block at `Sidebar.tsx:205-236` (the `<div className="flex-1 overflow-y-auto ...">` containing the `<ul>` of `visibleWorkspaces`) with:

```tsx
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {workspaces.length === 0 ? (
          <EmptyState title="No workspaces yet." action={{ label: "New workspace", onClick: onNewWorkspace }} />
        ) : visibleWorkspaces.length === 0 ? (
          <EmptyState title="No matches." />
        ) : q ? (
          <ul className="flex flex-col">{visibleWorkspaces.map((ws, i) => renderRow(ws, i))}</ul>
        ) : (
          <div className="flex flex-col gap-1">
            {pinned.length > 0 && <ul className="flex flex-col">{pinned.map((ws, i) => renderRow(ws, i))}</ul>}
            {groups.map((group) =>
              group.kind === "override" ? (
                <div key={group.key}>
                  <WorkspaceGroupHeader
                    label={group.label}
                    count={group.workspaces.length}
                    collapsed={collapsedGroups.has(group.key)}
                    onToggle={() => toggleGroup(group.key)}
                  />
                  {!collapsedGroups.has(group.key) && (
                    <ul className="flex flex-col">{group.workspaces.map((ws, i) => renderRow(ws, i))}</ul>
                  )}
                </div>
              ) : (
                <div key={group.key}>
                  <WorkspaceGroupHeader
                    label={group.label}
                    count={group.projects.reduce((n, p) => n + p.workspaces.length, 0)}
                    collapsed={collapsedGroups.has(group.key)}
                    onToggle={() => toggleGroup(group.key)}
                  />
                  {!collapsedGroups.has(group.key) &&
                    group.projects.map((project) => (
                      <div key={project.key}>
                        <WorkspaceGroupHeader
                          label={project.label}
                          count={project.workspaces.length}
                          collapsed={collapsedGroups.has(project.key)}
                          onToggle={() => toggleGroup(project.key)}
                          nested
                        />
                        {!collapsedGroups.has(project.key) && (
                          <ul className="flex flex-col">{project.workspaces.map((ws, i) => renderRow(ws, i))}</ul>
                        )}
                      </div>
                    ))}
                </div>
              ),
            )}
          </div>
        )}
      </div>
```

- [ ] **Step 10: Run the Sidebar tests to verify they pass**

Run: `pnpm --filter atelier-desktop test Sidebar.test`
Expected: PASS, including the new grouping tests and every pre-existing test in the file.

- [ ] **Step 11: Commit**

```bash
git add apps/desktop/src/components/Sidebar.tsx apps/desktop/src/components/Sidebar.test.tsx
git commit -m "feat(sidebar): render workspaces grouped by machine/project with collapsible headers"
```

---

### Task 6: Manual override UI — `WorkspaceGroupDialog` + context menu wiring

**Files:**
- Create: `apps/desktop/src/components/organisms/WorkspaceGroupDialog.tsx`
- Create: `apps/desktop/src/components/organisms/WorkspaceGroupDialog.test.tsx`
- Modify: `apps/desktop/src/components/molecules/WorkspaceContextMenu.tsx`
- Modify: `apps/desktop/src/components/molecules/WorkspaceContextMenu.test.tsx`

**Interfaces:**
- Consumes: `useWorkspaces` selectors `setGroupOverride` and `workspaces` (Task 2), `Dialog`/`DialogContent`/`DialogFooter`/`DialogHeader`/`DialogTitle` (`@/components/ui/dialog`), `Input`/`Button` (`@/components/ui`).
- Produces: `WorkspaceGroupDialog(props: { workspace: Workspace; open: boolean; onOpenChange: (open: boolean) => void })`, wired into `WorkspaceContextMenu` — no other task depends on this one.

- [ ] **Step 1: Write the failing dialog test**

Create `apps/desktop/src/components/organisms/WorkspaceGroupDialog.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";

const { mockSetGroupOverride, mockAllWorkspaces } = vi.hoisted(() => ({
  mockSetGroupOverride: vi.fn(),
  mockAllWorkspaces: [] as Workspace[],
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (
    sel: (s: { setGroupOverride: typeof mockSetGroupOverride; workspaces: Workspace[] }) => unknown,
  ) => sel({ setGroupOverride: mockSetGroupOverride, workspaces: mockAllWorkspaces }),
}));

import { WorkspaceGroupDialog } from "./WorkspaceGroupDialog";

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "Test Workspace",
    folder: "/home/user/project",
    agentId: "claude",
    createdAt: Date.now(),
    sessionCount: 0,
    ...overrides,
  };
}

beforeEach(() => {
  mockSetGroupOverride.mockClear();
  mockAllWorkspaces.length = 0;
});

describe("WorkspaceGroupDialog", () => {
  it("does not render dialog content when closed", () => {
    render(<WorkspaceGroupDialog workspace={makeWorkspace()} open={false} onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Move to group")).not.toBeInTheDocument();
  });

  it("seeds the input from the workspace's existing groupOverride", () => {
    render(
      <WorkspaceGroupDialog
        workspace={makeWorkspace({ groupOverride: "Personal" })}
        open={true}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByDisplayValue("Personal")).toBeInTheDocument();
  });

  it("does not show a Clear override button when no override is set", () => {
    render(<WorkspaceGroupDialog workspace={makeWorkspace()} open={true} onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Clear override")).not.toBeInTheDocument();
  });

  it("shows a Clear override button when an override is set, and clicking it clears via setGroupOverride(id, undefined)", async () => {
    const onOpenChange = vi.fn();
    render(
      <WorkspaceGroupDialog
        workspace={makeWorkspace({ groupOverride: "Personal" })}
        open={true}
        onOpenChange={onOpenChange}
      />,
    );
    fireEvent.click(screen.getByText("Clear override"));
    await Promise.resolve();
    expect(mockSetGroupOverride).toHaveBeenCalledWith("ws-1", undefined);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("typing a value and clicking Save calls setGroupOverride with the trimmed value", async () => {
    const onOpenChange = vi.fn();
    render(<WorkspaceGroupDialog workspace={makeWorkspace()} open={true} onOpenChange={onOpenChange} />);
    fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "  Work  " } });
    fireEvent.click(screen.getByText("Save"));
    await Promise.resolve();
    expect(mockSetGroupOverride).toHaveBeenCalledWith("ws-1", "  Work  ");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("lists distinct existing groupOverride values from other workspaces as datalist suggestions", () => {
    mockAllWorkspaces.push(
      makeWorkspace({ id: "ws-2", groupOverride: "Personal" }),
      makeWorkspace({ id: "ws-3", groupOverride: "Work" }),
      makeWorkspace({ id: "ws-4", groupOverride: "Personal" }),
    );
    const { container } = render(
      <WorkspaceGroupDialog workspace={makeWorkspace()} open={true} onOpenChange={vi.fn()} />,
    );
    const options = [...container.querySelectorAll("datalist option")].map((o) => o.getAttribute("value"));
    expect(options).toEqual(["Personal", "Work"]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter atelier-desktop test WorkspaceGroupDialog`
Expected: FAIL — `Cannot find module './WorkspaceGroupDialog'`.

- [ ] **Step 3: Implement `WorkspaceGroupDialog.tsx`**

Create `apps/desktop/src/components/organisms/WorkspaceGroupDialog.tsx`:

```tsx
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

type Props = {
  workspace: Workspace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function WorkspaceGroupDialog({ workspace, open, onOpenChange }: Props) {
  const setGroupOverride = useWorkspaces((s) => s.setGroupOverride);
  const allWorkspaces = useWorkspaces((s) => s.workspaces);
  const [value, setValue] = useState(workspace.groupOverride ?? "");

  useEffect(() => {
    if (open) setValue(workspace.groupOverride ?? "");
  }, [open, workspace.groupOverride]);

  const existingGroups = [
    ...new Set(allWorkspaces.map((w) => w.groupOverride).filter((g): g is string => Boolean(g))),
  ].sort();

  async function save() {
    await setGroupOverride(workspace.id, value);
    onOpenChange(false);
  }

  async function clear() {
    await setGroupOverride(workspace.id, undefined);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Move to group
          </DialogTitle>
          <p className="font-mono text-[10px] text-muted-foreground">
            Overrides the auto-detected machine/project grouping for this workspace.
          </p>
        </DialogHeader>

        <Input
          id="workspace-group-override"
          aria-label="Group name"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="e.g. Personal"
          list="workspace-group-suggestions"
          className="font-mono text-xs"
        />
        <datalist id="workspace-group-suggestions">
          {existingGroups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>

        <DialogFooter>
          {workspace.groupOverride && (
            <Button variant="outline" onClick={() => void clear()}>
              Clear override
            </Button>
          )}
          <Button onClick={() => void save()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter atelier-desktop test WorkspaceGroupDialog`
Expected: PASS, all 6 tests green.

- [ ] **Step 5: Write the failing context-menu test**

In `apps/desktop/src/components/molecules/WorkspaceContextMenu.test.tsx`, append inside the `describe("WorkspaceContextMenu", ...)` block (after the "Launch defaults…" test, before the closing `});` at line 188):

```ts
  it('shows a "Move to group…" item and clicking it opens the group dialog', async () => {
    renderMenu();
    fireEvent.click(await screen.findByText("Move to group…"));
    expect(await screen.findByText("Move to group")).toBeInTheDocument();
  });
```

- [ ] **Step 6: Run the test to verify it fails**

Run: `pnpm --filter atelier-desktop test WorkspaceContextMenu -- -t "Move to group"`
Expected: FAIL — no "Move to group…" text found in the menu.

- [ ] **Step 7: Wire the menu item into `WorkspaceContextMenu.tsx`**

In `apps/desktop/src/components/molecules/WorkspaceContextMenu.tsx`:

Add `FolderInput` to the existing lucide import (line 2):

```ts
import { Pencil, Trash2, Bot, Download, Pin, PinOff, Variable, SlidersHorizontal, Bell, BellOff, FolderInput } from "lucide-react";
```

Add the dialog import after the existing `WorkspaceLaunchDefaultsDialog` import (line 17):

```ts
import { WorkspaceGroupDialog } from "@/components/organisms/WorkspaceGroupDialog";
```

Add open state alongside the existing dialog state (after line 33, `const [launchDefaultsOpen, setLaunchDefaultsOpen] = useState(false);`):

```ts
  const [groupOpen, setGroupOpen] = useState(false);
```

Add the menu item after the "Launch defaults…" item (after line 107's closing `</ContextMenuItem>`, before the `<ContextMenuItem onClick={() => void handleExport()}>` item):

```tsx
      <ContextMenuItem onClick={() => setGroupOpen(true)}>
        <FolderInput className="size-3" />
        Move to group…
      </ContextMenuItem>
```

Render the dialog alongside the existing two dialogs (after line 129's `<WorkspaceLaunchDefaultsDialog .../>`):

```tsx
    <WorkspaceGroupDialog workspace={workspace} open={groupOpen} onOpenChange={setGroupOpen} />
```

- [ ] **Step 8: Run the test to verify it passes**

Run: `pnpm --filter atelier-desktop test WorkspaceContextMenu`
Expected: PASS, all tests in the file green including the new one.

- [ ] **Step 9: Commit**

```bash
git add apps/desktop/src/components/organisms/WorkspaceGroupDialog.tsx apps/desktop/src/components/organisms/WorkspaceGroupDialog.test.tsx apps/desktop/src/components/molecules/WorkspaceContextMenu.tsx apps/desktop/src/components/molecules/WorkspaceContextMenu.test.tsx
git commit -m "feat(sidebar): add Move to group dialog and wire it into the workspace context menu"
```

---

### Task 7: Full verification pass

**Files:** none (verification only).

- [ ] **Step 1: Run the full desktop test suite**

Run: `pnpm --filter atelier-desktop test`
Expected: PASS, no regressions across the whole app.

- [ ] **Step 2: Run typecheck**

Run: `pnpm -r typecheck`
Expected: PASS, no type errors (in particular, confirm `WorkspaceGroup`'s discriminated union narrows correctly everywhere it's consumed in `Sidebar.tsx`).

- [ ] **Step 3: Commit (only if any fixups were needed in Steps 1-2)**

```bash
git add -A
git commit -m "fix: address typecheck/test fallout from workspace grouping"
```
