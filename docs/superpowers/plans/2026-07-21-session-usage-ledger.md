# Session Usage Ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace `UsageTab`'s day×model rollup with a flat, sortable/filterable table of individual sessions — token/cost per session, filterable by workspace.

**Architecture:** Two new pure data-layer additions (`sessionRows` in `lib/usage.ts`, `sessionWorkspaceMap` in a new sibling file to `lib/sessionAccountMap.ts`) feed a new `SessionLedgerRow` molecule rendered in a loop from a rewritten `UsageTab` organism. `UsageTab` keeps its existing per-machine fetch/timeout plumbing untouched and only changes what it does with the resolved `files: FileUsage[]` — building `SessionRow[]`, sorting them client-side, and filtering by workspace client-side. No new Tauri command; no new Rust code.

**Tech Stack:** React 19 + TypeScript, Zustand (`useWorkspaces`), Vitest + Testing Library, Tailwind v4, shadcn/ui `Select`.

## Global Constraints

- Every new module must ship with unit tests; pure functions get full branch coverage (project `CLAUDE.md`, Testing section).
- No comments except where the *why* is non-obvious; don't explain what well-named code already says (project `CLAUDE.md`, Conventions).
- No error handling/validation for scenarios that can't happen; trust internal call sites (project `CLAUDE.md`, Conventions).
- Atomic Design placement: `SessionLedgerRow` is a molecule (small composition of atoms, used in a loop, independently testable) → `apps/desktop/src/components/molecules/`. `UsageTab` stays an organism (orchestration + its own state) → `apps/desktop/src/components/organisms/` (design spec §4).
- One component per `.tsx` file; the sortable table-header button stays as a non-exported inline helper function in `UsageTab.tsx` (thin enough to qualify for the "tiny render helper" exception — design spec §4 explicitly calls this out).
- Every native form field needs an `id`/`name` plus an associated label or `aria-label` (project `CLAUDE.md`, Accessibility). The workspace-filter `<Select>` trigger gets `aria-label="Filter by workspace"`.
- D.R.Y.: reuse `sumTotals`/`costForDays`/`byModel` from `lib/usage.ts` and `modelColor`/`modelLabel` from `lib/modelPricing.ts` as-is; reuse the `Button`/`Select` UI atoms already in the codebase — no new dropdown primitive (design spec §3).
- Test command: `pnpm --filter @atelier/desktop test <path>` (this repo's `test` script is `vitest run`; passing a path argument scopes the run to matching test files).
- No per-ticket rollup — out of scope (design spec §"Scope boundary").

---

### Task 1: `lib/sessionWorkspaceMap.ts` — session-to-workspace attribution

**Files:**
- Create: `apps/desktop/src/lib/sessionWorkspaceMap.ts`
- Test: `apps/desktop/src/lib/sessionWorkspaceMap.test.ts`

**Interfaces:**
- Consumes: `collectLeaves` from `apps/desktop/src/lib/paneTree.ts` (`export function collectLeaves(node: PaneNode | null): LeafNode[]`); `WorkspaceLayout` type from `apps/desktop/src/lib/workspaceTypes.ts` (`{ root: PaneNode | null; activeSessionId: string }`); `makeLeaf` from `paneTree.ts` (test only).
- Produces: `export type WorkspaceRef = { id: string; name: string }` and `export function sessionWorkspaceMap(workspaces: WorkspaceRef[], layouts: Record<string, WorkspaceLayout>): Record<string, string>` — consumed by Task 2's `sessionRows` (indirectly, via Task 4's `UsageTab`) and directly by Task 4.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { sessionWorkspaceMap } from "./sessionWorkspaceMap";
import { makeLeaf } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

function layoutWith(claudeSessionId: string | undefined): WorkspaceLayout {
  return {
    root: makeLeaf({ sessionId: "s1", kind: "agent", status: "working", claudeSessionId }),
    activeSessionId: "s1",
  };
}

describe("sessionWorkspaceMap", () => {
  it("maps claudeSessionId to the workspace name for a session that has one", () => {
    const map = sessionWorkspaceMap([{ id: "ws-1", name: "Frontend" }], { "ws-1": layoutWith("cs-1") });
    expect(map).toEqual({ "cs-1": "Frontend" });
  });

  it("omits a session missing claudeSessionId", () => {
    const map = sessionWorkspaceMap([{ id: "ws-1", name: "Frontend" }], { "ws-1": layoutWith(undefined) });
    expect(map).toEqual({});
  });

  it("merges across multiple workspaces without colliding", () => {
    const map = sessionWorkspaceMap(
      [
        { id: "ws-1", name: "Frontend" },
        { id: "ws-2", name: "Backend" },
      ],
      { "ws-1": layoutWith("cs-1"), "ws-2": layoutWith("cs-2") },
    );
    expect(map).toEqual({ "cs-1": "Frontend", "cs-2": "Backend" });
  });

  it("skips a workspace with no layout yet", () => {
    const map = sessionWorkspaceMap([{ id: "ws-1", name: "Frontend" }], {});
    expect(map).toEqual({});
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/lib/sessionWorkspaceMap.test.ts`
Expected: FAIL with "Cannot find module './sessionWorkspaceMap'" (or similar resolution error — the source file doesn't exist yet).

- [ ] **Step 3: Write minimal implementation**

```ts
import { collectLeaves } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

export type WorkspaceRef = { id: string; name: string };

// Maps a Claude session's UUID (the same id a transcript file is named
// after) to the workspace it was launched from. Only covers currently-open
// workspaces; sessions launched outside Atelier, or whose workspace has
// since been deleted, are absent and fall back to "Unattributed" wherever
// this map is consulted — same convention lib/sessionAccountMap.ts
// establishes for account attribution.
export function sessionWorkspaceMap(
  workspaces: WorkspaceRef[],
  layouts: Record<string, WorkspaceLayout>,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const ws of workspaces) {
    const root = layouts[ws.id]?.root ?? null;
    for (const leaf of collectLeaves(root)) {
      if (leaf.session.claudeSessionId) map[leaf.session.claudeSessionId] = ws.name;
    }
  }
  return map;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/lib/sessionWorkspaceMap.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/sessionWorkspaceMap.ts apps/desktop/src/lib/sessionWorkspaceMap.test.ts
git commit -m "feat(desktop): add sessionWorkspaceMap for session→workspace attribution"
```

---

### Task 2: `sessionRows` in `lib/usage.ts` — per-session ledger rows

**Files:**
- Modify: `apps/desktop/src/lib/usage.ts` (append after `groupUsageByAccount`, currently ending around line 165)
- Test: `apps/desktop/src/lib/usage.test.ts` (append a new `describe("sessionRows", ...)` block)

**Interfaces:**
- Consumes: `FileUsage` (`{ sessionId: string | null; days: DayModel[] }`), `sumTotals(days: DayModel[]): UsageTotals`, `costForDays(days: DayModel[]): { total: number; hasUnpriced: boolean }` — all already in `lib/usage.ts`. Also consumes the `Record<string, string>` shape produced by Task 1's `sessionWorkspaceMap` and the existing `sessionAccountMap`, plus `{ id: string; label: string }[]` account metadata — but only as generic parameter types, not as direct imports (keeps `lib/usage.ts` free of a dependency on `lib/sessionWorkspaceMap.ts`/`lib/sessionAccountMap.ts`).
- Produces: `export type SessionRow = { sessionId: string; workspaceLabel: string; accountLabel: string; models: string[]; totals: UsageTotals; cost: { total: number; hasUnpriced: boolean }; lastActive: string }` and `export function sessionRows(files: FileUsage[], workspaceMap: Record<string, string>, accountMap: Record<string, string>, accounts: { id: string; label: string }[]): SessionRow[]` — consumed by Task 4's `UsageTab`.

- [ ] **Step 1: Write the failing test**

```ts
describe("sessionRows", () => {
  const accounts = [{ id: "acc-1", label: "Work" }];

  it("builds one row per file with resolved workspace and account labels", () => {
    const files: FileUsage[] = [
      { sessionId: "s1", days: [day("2026-05-30", "claude-sonnet-4-6", 1_000_000, ["s1"])] },
    ];
    const rows = sessionRows(files, { s1: "Frontend" }, { s1: "acc-1" }, accounts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sessionId: "s1",
      workspaceLabel: "Frontend",
      accountLabel: "Work",
      models: ["claude-sonnet-4-6"],
      lastActive: "2026-05-30",
    });
    expect(rows[0].cost.total).toBeCloseTo(3, 6);
  });

  it("lists distinct models across a session's days, sorted", () => {
    const files: FileUsage[] = [
      {
        sessionId: "s1",
        days: [
          day("2026-05-29", "claude-opus-4-8", 1, ["s1"]),
          day("2026-05-30", "claude-sonnet-4-6", 1, ["s1"]),
        ],
      },
    ];
    const rows = sessionRows(files, {}, {}, accounts);
    expect(rows[0].models).toEqual(["claude-opus-4-8", "claude-sonnet-4-6"]);
  });

  it("falls back to Unattributed when a session has no workspace or account mapping", () => {
    const files: FileUsage[] = [{ sessionId: "s1", days: [day("2026-05-30", "m", 1, ["s1"])] }];
    const rows = sessionRows(files, {}, {}, accounts);
    expect(rows[0].workspaceLabel).toBe("Unattributed");
    expect(rows[0].accountLabel).toBe("Unattributed");
  });

  it("falls back to Unattributed for a null sessionId", () => {
    const files: FileUsage[] = [{ sessionId: null, days: [day("2026-05-30", "m", 1, [])] }];
    const rows = sessionRows(files, {}, {}, accounts);
    expect(rows[0].workspaceLabel).toBe("Unattributed");
    expect(rows[0].accountLabel).toBe("Unattributed");
  });

  it("returns an empty array for empty files", () => {
    expect(sessionRows([], {}, {}, accounts)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/lib/usage.test.ts`
Expected: FAIL with "sessionRows is not defined" (not exported from `./usage` yet).

- [ ] **Step 3: Write minimal implementation**

Append to `apps/desktop/src/lib/usage.ts`:

```ts
export type SessionRow = {
  sessionId: string;
  workspaceLabel: string;
  accountLabel: string;
  models: string[];
  totals: UsageTotals;
  cost: { total: number; hasUnpriced: boolean };
  lastActive: string;
};

// One row per transcript file (i.e. per Claude session), attributing tokens
// to the workspace and managed account resolved for that session. Sessions
// absent from either map (launched outside Atelier, or whose workspace/
// account has since been removed) render as "Unattributed" — same fallback
// convention groupUsageByAccount already establishes.
export function sessionRows(
  files: FileUsage[],
  workspaceMap: Record<string, string>,
  accountMap: Record<string, string>,
  accounts: { id: string; label: string }[],
): SessionRow[] {
  const labelById = new Map(accounts.map((a) => [a.id, a.label]));
  return files.map((f, i) => {
    const workspaceLabel = f.sessionId ? (workspaceMap[f.sessionId] ?? "Unattributed") : "Unattributed";
    const accountId = f.sessionId ? accountMap[f.sessionId] : undefined;
    const accountLabel = accountId ? (labelById.get(accountId) ?? accountId) : "Unattributed";
    const models = [...new Set(f.days.map((d) => d.model))].sort();
    const lastActive = f.days.reduce((max, d) => (d.date > max ? d.date : max), "");
    return {
      sessionId: f.sessionId ?? `unattributed-${i}`,
      workspaceLabel,
      accountLabel,
      models,
      totals: sumTotals(f.days),
      cost: costForDays(f.days),
      lastActive,
    };
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/lib/usage.test.ts`
Expected: PASS (all existing `usage.test.ts` tests plus the 5 new `sessionRows` tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/usage.ts apps/desktop/src/lib/usage.test.ts
git commit -m "feat(desktop): add sessionRows to build per-session usage ledger rows"
```

---

### Task 3: `SessionLedgerRow` molecule — one table row

**Files:**
- Create: `apps/desktop/src/components/molecules/SessionLedgerRow.tsx`
- Test: `apps/desktop/src/components/molecules/SessionLedgerRow.test.tsx`

**Interfaces:**
- Consumes: `SessionRow` type from Task 2 (`apps/desktop/src/lib/usage.ts`); `fmtCost(usd: number): string`, `fmtTokens(n: number): string`, `totalTokens(t: UsageTotals): number` (all already in `lib/usage.ts`); `modelColor(model: string): string`, `modelLabel(model: string): string` (already in `apps/desktop/src/lib/modelPricing.ts`).
- Produces: `export function SessionLedgerRow({ row }: { row: SessionRow }): JSX.Element` — renders a `<tr>` (must be mounted inside a `<table><tbody>`), consumed by Task 4's `UsageTab`.

- [ ] **Step 1: Write the failing test**

```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SessionLedgerRow } from "./SessionLedgerRow";
import type { SessionRow } from "@/lib/usage";

const baseRow: SessionRow = {
  sessionId: "s1",
  workspaceLabel: "Frontend",
  accountLabel: "Work",
  models: ["claude-sonnet-4-6"],
  totals: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 3 },
  cost: { total: 3, hasUnpriced: false },
  lastActive: "2026-05-30",
};

function renderRow(row: SessionRow) {
  return render(
    <table>
      <tbody>
        <SessionLedgerRow row={row} />
      </tbody>
    </table>,
  );
}

describe("SessionLedgerRow", () => {
  it("renders workspace, account, model badge, tokens, cost, messages and last active", () => {
    renderRow(baseRow);
    expect(screen.getByText("Frontend")).toBeInTheDocument();
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.getByText("Sonnet 4.6")).toBeInTheDocument();
    expect(screen.getByText("1.0M")).toBeInTheDocument();
    expect(screen.getByText("$3.00")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("2026-05-30")).toBeInTheDocument();
  });

  it("shows a no-pricing indicator instead of a dollar figure for an unpriced model", () => {
    renderRow({ ...baseRow, models: ["mystery-model"], cost: { total: 0, hasUnpriced: true } });
    expect(screen.getByText("no pricing")).toBeInTheDocument();
    expect(screen.queryByText(/^\$/)).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/components/molecules/SessionLedgerRow.test.tsx`
Expected: FAIL with "Failed to resolve import \"./SessionLedgerRow\"" (component file doesn't exist yet).

- [ ] **Step 3: Write minimal implementation**

```tsx
import { fmtCost, fmtTokens, totalTokens, type SessionRow } from "@/lib/usage";
import { modelColor, modelLabel } from "@/lib/modelPricing";

export function SessionLedgerRow({ row }: { row: SessionRow }) {
  return (
    <tr className="border-b border-border/50">
      <td className="px-2 py-1.5 font-mono text-[11px] text-foreground">{row.workspaceLabel}</td>
      <td className="px-2 py-1.5 font-mono text-[11px] text-foreground/80">{row.accountLabel}</td>
      <td className="px-2 py-1.5">
        <div className="flex flex-wrap gap-1">
          {row.models.map((m) => (
            <span
              key={m}
              className="rounded px-1.5 py-0.5 font-mono text-[9px]"
              style={{ backgroundColor: `${modelColor(m)}20`, color: modelColor(m) }}
            >
              {modelLabel(m)}
            </span>
          ))}
        </div>
      </td>
      <td className="px-2 py-1.5 text-right font-mono text-[11px] tabular-nums text-foreground/80">
        {fmtTokens(totalTokens(row.totals))}
      </td>
      <td className="px-2 py-1.5 text-right font-mono text-[11px] tabular-nums text-foreground/80">
        {row.cost.hasUnpriced ? (
          <span className="text-muted-foreground/40">no pricing</span>
        ) : (
          fmtCost(row.cost.total)
        )}
      </td>
      <td className="px-2 py-1.5 text-right font-mono text-[11px] tabular-nums text-foreground/60">
        {row.totals.messages}
      </td>
      <td className="px-2 py-1.5 font-mono text-[10px] text-muted-foreground/50">{row.lastActive}</td>
    </tr>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/components/molecules/SessionLedgerRow.test.tsx`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/SessionLedgerRow.tsx apps/desktop/src/components/molecules/SessionLedgerRow.test.tsx
git commit -m "feat(desktop): add SessionLedgerRow molecule for the usage ledger table"
```

---

### Task 4: `UsageTab` rewrite — sortable/filterable session ledger

**Files:**
- Modify: `apps/desktop/src/components/organisms/UsageTab.tsx` (full rewrite of the component body; the machine-resolution plumbing — `MachineState`, `WINDOWS`, `MACHINE_TIMEOUT_MS`, `withTimeout`, `resolveMachines`, `useAsyncList` wiring — is unchanged)
- Modify (rewrite): `apps/desktop/src/components/organisms/UsageTab.test.tsx`

**Interfaces:**
- Consumes: `sessionRows` (Task 2, `apps/desktop/src/lib/usage.ts`), `sessionWorkspaceMap` (Task 1, `apps/desktop/src/lib/sessionWorkspaceMap.ts`), `sessionAccountMap` (existing, `apps/desktop/src/lib/sessionAccountMap.ts`), `SessionLedgerRow` (Task 3, `apps/desktop/src/components/molecules/SessionLedgerRow.tsx`), `filterFileUsage(files: FileUsage[], window: Window, now: number): FileUsage[]` (existing, `lib/usage.ts`), `totalTokens` (existing, `lib/usage.ts`), `Select`/`SelectContent`/`SelectItem`/`SelectTrigger`/`SelectValue` (existing, `@/components/ui/select`).
- Produces: `export function UsageTab(): JSX.Element` (existing export, same name/shape) — consumed by whatever screen currently renders the Usage tab (unchanged call site, out of scope for this plan).

- [ ] **Step 1: Write the failing test**

Replace the full contents of `apps/desktop/src/components/organisms/UsageTab.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { UsageTab } from "./UsageTab";
import { useWorkspaces } from "@/store/workspaces";

const TODAY = new Date().toISOString().slice(0, 10);

const usageDay = (date: string, model: string, input: number, sid: string) => ({
  date,
  model,
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: [sid],
});

const fileFor = (sessionId: string, date: string, model: string, input: number) => ({
  sessionId,
  days: [usageDay(date, model, input, sessionId)],
});

function mockInvoke(overrides: {
  hosts?: unknown[];
  localUsage?: unknown;
  remoteUsage?: unknown;
  localAccounts?: unknown[];
  remoteAccounts?: unknown[];
} = {}) {
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "read_ssh_hosts") return Promise.resolve(overrides.hosts ?? []);
    if (cmd === "read_local_claude_account")
      return Promise.resolve({ status: "ok", email: "x@y.z", organizationName: null, displayName: null });
    if (cmd === "read_remote_claude_account")
      return Promise.resolve({ status: "ok", email: "x@y.z", organizationName: null, displayName: null });
    if (cmd === "read_local_usage") return Promise.resolve(overrides.localUsage ?? { days: [], files: [] });
    if (cmd === "read_remote_usage") return Promise.resolve(overrides.remoteUsage ?? { days: [], files: [] });
    if (cmd === "list_local_accounts") return Promise.resolve(overrides.localAccounts ?? []);
    if (cmd === "list_remote_accounts") return Promise.resolve(overrides.remoteAccounts ?? []);
    return Promise.resolve(null);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useWorkspaces.setState({ workspaces: [], layouts: {} });
});

describe("UsageTab", () => {
  it("renders one session row per transcript file, Unattributed when unmapped", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] } });
    render(<UsageTab />);
    await waitFor(() => expect(screen.getAllByText("Unattributed")).toHaveLength(2));
  });

  it("attributes a mapped session's tokens to its workspace label", async () => {
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Frontend", folder: "/p", agentId: "claude", createdAt: 1, sessionCount: 0 },
      ],
      layouts: {
        "ws-1": {
          activeSessionId: "p1",
          root: { id: "r", type: "leaf", session: { sessionId: "p1", kind: "agent", status: "working", claudeSessionId: "s1" } },
        },
      },
    });
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] } });

    render(<UsageTab />);
    expect(await screen.findByText("Frontend")).toBeInTheDocument();
  });

  it("filters rows by the selected workspace", async () => {
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Frontend", folder: "/p", agentId: "claude", createdAt: 1, sessionCount: 0 },
      ],
      layouts: {
        "ws-1": {
          activeSessionId: "p1",
          root: { id: "r", type: "leaf", session: { sessionId: "p1", kind: "agent", status: "working", claudeSessionId: "s1" } },
        },
      },
    });
    mockInvoke({
      localUsage: {
        days: [],
        files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10), fileFor("s2", TODAY, "claude-sonnet-4-6", 20)],
      },
    });

    const user = userEvent.setup();
    render(<UsageTab />);
    await screen.findByText("Frontend");
    expect(screen.getByText("Unattributed")).toBeInTheDocument();

    await user.click(screen.getByRole("combobox", { name: "Filter by workspace" }));
    await user.click(await screen.findByText("Frontend", { selector: "[role='option'] *" }));

    await waitFor(() => expect(screen.queryByText("Unattributed")).not.toBeInTheDocument());
    expect(screen.getByText("Frontend")).toBeInTheDocument();
  });

  it("sorts rows by column, toggling ascending then descending on repeat click", async () => {
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Zeta", folder: "/p", agentId: "claude", createdAt: 1, sessionCount: 0 },
        { id: "ws-2", type: "workbench", name: "Alpha", folder: "/p", agentId: "claude", createdAt: 1, sessionCount: 0 },
      ],
      layouts: {
        "ws-1": {
          activeSessionId: "p1",
          root: { id: "r1", type: "leaf", session: { sessionId: "p1", kind: "agent", status: "working", claudeSessionId: "s1" } },
        },
        "ws-2": {
          activeSessionId: "p2",
          root: { id: "r2", type: "leaf", session: { sessionId: "p2", kind: "agent", status: "working", claudeSessionId: "s2" } },
        },
      },
    });
    mockInvoke({
      localUsage: {
        days: [],
        files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10), fileFor("s2", TODAY, "claude-sonnet-4-6", 20)],
      },
    });

    render(<UsageTab />);
    await screen.findByText("Zeta");

    const rowOrder = () => screen.getAllByRole("row").slice(1).map((r) => r.textContent ?? "");

    fireEvent.click(screen.getByRole("button", { name: /^Workspace/ }));
    await waitFor(() => expect(rowOrder()[0]).toContain("Alpha"));

    fireEvent.click(screen.getByRole("button", { name: /^Workspace/ }));
    await waitFor(() => expect(rowOrder()[0]).toContain("Zeta"));
  });

  it("shows the empty state when there is no usage in the window", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageTab />);
    expect(await screen.findByText(/No usage in this window\./i)).toBeInTheDocument();
  });

  it("shows an error banner when read_ssh_hosts rejects", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.reject("boom");
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.resolve({ days: [], files: [] });
      if (cmd === "list_local_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<UsageTab />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/failed to load remote machines/i);
  });

  it("switches window without re-fetching", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("old", "2020-01-01", "claude-sonnet-4-6", 99)] } });

    render(<UsageTab />);
    await screen.findByText(/No usage in this window\./i);
    const callsBefore = invoke.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(invoke.mock.calls.length).toBe(callsBefore);
    expect(await screen.findByText("2020-01-01")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/components/organisms/UsageTab.test.tsx`
Expected: FAIL — the current `UsageTab` renders `UsageAccountCard`s keyed by email/account group, not a session table, so none of the new queries (`"Unattributed"` twice, `"Frontend"`, the `combobox` named "Filter by workspace", the `/^Workspace/` sort button) resolve; e.g. "Unable to find an accessible element with the role \"combobox\" and name \"Filter by workspace\"".

- [ ] **Step 3: Write minimal implementation**

Replace the full contents of `apps/desktop/src/components/organisms/UsageTab.tsx`:

```tsx
import { useCallback, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SessionLedgerRow } from "@/components/molecules/SessionLedgerRow";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { readLocalAccount, readRemoteAccount } from "@/lib/claudeAccount";
import { listLocalAccounts, listRemoteAccounts, type AccountMeta } from "@/lib/claudeAccounts";
import {
  filterFileUsage,
  sessionRows,
  totalTokens,
  readLocalUsage,
  readRemoteUsage,
  type DayModel,
  type FileUsage,
  type SessionRow,
  type Window,
} from "@/lib/usage";
import { sessionAccountMap } from "@/lib/sessionAccountMap";
import { sessionWorkspaceMap } from "@/lib/sessionWorkspaceMap";
import { useAsyncList } from "@/lib/useAsyncList";
import { useWorkspaces } from "@/store/workspaces";
import type { SshHost } from "@/lib/agents";

type MachineState = {
  id: string;
  label: string;
  status: "pending" | "done" | "error";
  email: string | null;
  days: DayModel[];
  files: FileUsage[];
  accounts: AccountMeta[];
};

const WINDOWS: { id: Window; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "all", label: "All" },
];

const MACHINE_TIMEOUT_MS = 90_000;

const ALL_WORKSPACES = "__all_workspaces__";

type SortKey = "workspaceLabel" | "accountLabel" | "tokens" | "cost" | "messages" | "lastActive";

function compareRows(a: SessionRow, b: SessionRow, key: SortKey): number {
  switch (key) {
    case "workspaceLabel":
      return a.workspaceLabel.localeCompare(b.workspaceLabel);
    case "accountLabel":
      return a.accountLabel.localeCompare(b.accountLabel);
    case "tokens":
      return totalTokens(a.totals) - totalTokens(b.totals);
    case "cost":
      return a.cost.total - b.cost.total;
    case "messages":
      return a.totals.messages - b.totals.messages;
    case "lastActive":
      return a.lastActive.localeCompare(b.lastActive);
  }
}

function SortableHeader({
  label,
  active,
  dir,
  onClick,
}: {
  label: string;
  active: boolean;
  dir: "asc" | "desc";
  onClick: () => void;
}) {
  return (
    <th className="px-2 py-1.5 text-left">
      <button
        type="button"
        className="font-mono text-[9px] tracking-[0.1em] text-muted-foreground/60 uppercase"
        onClick={onClick}
      >
        {label}
        {active ? (dir === "asc" ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([p.finally(() => clearTimeout(timer)), timeout]);
}

export function UsageTab() {
  const [machines, setMachines] = useState<MachineState[]>([]);
  const [range, setRange] = useState<Window>("today");
  const [workspaceFilter, setWorkspaceFilter] = useState<string>(ALL_WORKSPACES);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "cost", dir: "desc" });
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useWorkspaces((s) => s.layouts);

  const resolveMachines = useCallback((hosts: SshHost[]) => {
    const update = (id: string, patch: Partial<MachineState>) =>
      setMachines((ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m)));

    // Each machine resolves independently so the local one (and any fast host)
    // renders immediately — a slow/cold/unreachable host never blocks the tab.
    // A backstop timeout guarantees a machine can't stay "pending" forever.
    const run = (
      id: string,
      account: Promise<{ status: string; email: string | null }>,
      usage: Promise<{ days: DayModel[]; files: FileUsage[] }>,
      accounts: Promise<AccountMeta[]>,
    ) =>
      withTimeout(Promise.all([account, usage, accounts.catch(() => [])]), MACHINE_TIMEOUT_MS)
        .then(([acc, u, accs]) =>
          update(id, {
            status: "done",
            email: acc.status === "ok" ? acc.email : null,
            days: u.days,
            files: u.files,
            accounts: accs,
          }),
        )
        .catch(() => update(id, { status: "error", email: null, days: [], files: [], accounts: [] }));

    setMachines([
      { id: "local", label: "This machine", status: "pending", email: null, days: [], files: [], accounts: [] },
      ...hosts.map((h) => ({
        id: h.alias, label: h.alias, status: "pending" as const, email: null, days: [], files: [], accounts: [],
      })),
    ]);

    void run("local", readLocalAccount(), readLocalUsage(), listLocalAccounts());
    for (const h of hosts) {
      void run(h.alias, readRemoteAccount(h.alias), readRemoteUsage(h.alias), listRemoteAccounts(h.alias));
    }
  }, []);

  const { status: hostsStatus, reload: reloadHosts } = useAsyncList<SshHost>(
    () => invoke<SshHost[]>("read_ssh_hosts"),
    { onSettled: resolveMachines },
  );

  const now = Date.now();
  const doneMachines = machines.filter((m) => m.status === "done");

  const rows = useMemo(
    () =>
      sessionRows(
        doneMachines.flatMap((m) => filterFileUsage(m.files, range, now)),
        sessionWorkspaceMap(workspaces, layouts),
        sessionAccountMap(workspaces, layouts),
        doneMachines.flatMap((m) => m.accounts),
      ),
    [doneMachines, range, now, workspaces, layouts],
  );

  const workspaceOptions = useMemo(() => [...new Set(rows.map((r) => r.workspaceLabel))].sort(), [rows]);

  const filteredRows =
    workspaceFilter === ALL_WORKSPACES ? rows : rows.filter((r) => r.workspaceLabel === workspaceFilter);

  const sortedRows = [...filteredRows].sort((a, b) => {
    const cmp = compareRows(a, b, sort.key);
    return sort.dir === "asc" ? cmp : -cmp;
  });

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

  const pending = machines.filter((m) => m.status === "pending").length;
  const errored = machines.filter((m) => m.status === "error").length;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div className="flex gap-1">
          {WINDOWS.map((w) => (
            <Button
              key={w.id}
              variant={range === w.id ? "default" : "outline"}
              size="xs"
              onClick={() => setRange(w.id)}
            >
              {w.label}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <Select value={workspaceFilter} onValueChange={setWorkspaceFilter}>
            <SelectTrigger size="sm" className="font-mono text-xs" aria-label="Filter by workspace">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_WORKSPACES}>All workspaces</SelectItem>
              {workspaceOptions.map((w) => (
                <SelectItem key={w} value={w}>
                  {w}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon-xs" onClick={reloadHosts} aria-label="Refresh usage">
            <RefreshCw className={`size-3 ${pending > 0 ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {hostsStatus === "error" && (
        <ErrorBanner
          message="Failed to load remote machines — showing this machine only."
          onDismiss={reloadHosts}
        />
      )}

      {hostsStatus === "loading" && machines.length === 0 ? (
        <div className="flex justify-center py-2">
          <LoadingSpinner className="size-4" />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {sortedRows.length > 0 && (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-border/50">
                  <SortableHeader
                    label="Workspace"
                    active={sort.key === "workspaceLabel"}
                    dir={sort.dir}
                    onClick={() => toggleSort("workspaceLabel")}
                  />
                  <SortableHeader
                    label="Account"
                    active={sort.key === "accountLabel"}
                    dir={sort.dir}
                    onClick={() => toggleSort("accountLabel")}
                  />
                  <th className="px-2 py-1.5 text-left font-mono text-[9px] tracking-[0.1em] text-muted-foreground/60 uppercase">
                    Model(s)
                  </th>
                  <SortableHeader
                    label="Tokens"
                    active={sort.key === "tokens"}
                    dir={sort.dir}
                    onClick={() => toggleSort("tokens")}
                  />
                  <SortableHeader
                    label="Est. cost"
                    active={sort.key === "cost"}
                    dir={sort.dir}
                    onClick={() => toggleSort("cost")}
                  />
                  <SortableHeader
                    label="Messages"
                    active={sort.key === "messages"}
                    dir={sort.dir}
                    onClick={() => toggleSort("messages")}
                  />
                  <SortableHeader
                    label="Last active"
                    active={sort.key === "lastActive"}
                    dir={sort.dir}
                    onClick={() => toggleSort("lastActive")}
                  />
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((r, i) => (
                  <SessionLedgerRow key={`${r.sessionId}-${i}`} row={r} />
                ))}
              </tbody>
            </table>
          )}

          {pending > 0 && (
            <p className="px-1 py-2 font-mono text-[10px] text-muted-foreground/30">
              Loading {pending} machine{pending > 1 ? "s" : ""}…
            </p>
          )}
          {pending === 0 && sortedRows.length === 0 && (
            <p className="px-1 py-3 font-mono text-[10px] text-muted-foreground/30">No usage in this window.</p>
          )}
          {errored > 0 && (
            <p className="px-1 font-mono text-[9px] text-destructive/50">
              {errored} machine{errored > 1 ? "s" : ""} unreachable.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/components/organisms/UsageTab.test.tsx`
Expected: PASS (7 tests)

- [ ] **Step 5: Run the full desktop test suite and typecheck to confirm no regressions**

Run: `pnpm --filter @atelier/desktop test && pnpm --filter @atelier/desktop typecheck`
Expected: PASS — no other file imports `groupUsageByEmail`, `groupUsageByAccount`, or the removed `GroupBy` type from `UsageTab.tsx` (they remain exported from `lib/usage.ts` for any other consumer, only `UsageTab.tsx` stops using them), and `UsageAccountCard`/`UsageModelBar` are untouched (still used elsewhere if any other screen renders them — if this run's typecheck flags them as newly-orphaned exports, that's expected and out of scope: they aren't deleted since deletion wasn't requested and another surface may still reference them).

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/components/organisms/UsageTab.tsx apps/desktop/src/components/organisms/UsageTab.test.tsx
git commit -m "feat(desktop): rewrite UsageTab as a sortable/filterable session ledger"
```

---

## Post-plan note

`UsageAccountCard.tsx`/`UsageAccountCard.test.tsx` and the `groupUsageByEmail`/`groupUsageByAccount`/`GroupBy` machinery in `lib/usage.ts` are no longer referenced by `UsageTab` after Task 4, but this plan does not delete them — check with a repo-wide search (`grep -r "UsageAccountCard" apps/desktop/src`) before removing anything, since deleting working, tested code that might still be reachable from elsewhere is a separate decision outside this plan's scope.
