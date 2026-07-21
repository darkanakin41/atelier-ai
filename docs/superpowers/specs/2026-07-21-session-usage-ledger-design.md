# Session usage ledger — design

> Issue: [#173](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/173) · Date: 2026-07-21 · Status: approved, pre-implementation

## Goal

Replace `UsageTab`'s day×model rollup with a flat, sortable/filterable table of individual sessions — token/cost per session, filterable by workspace. Per-ticket rollup is explicitly out of scope (Board Spaces, the ticket-linking feature this would depend on, is milestone 2.2.0 and doesn't exist yet) — not stubbed, just omitted.

`lib/usage.ts` already does almost all of the hard work: `read_local_usage`/`read_remote_usage` (Rust, `commands/usage.rs`) return `UsageStats { days, files }` where `files: FileUsage[]` is already per-transcript-file (i.e. per session). `groupUsageByAccount` already shows the `sessionId → attribute` mapping pattern this design reuses for workspace attribution.

## 1. New data layer — `lib/usage.ts`

```ts
export type SessionRow = {
  sessionId: string;
  workspaceLabel: string; // "Unattributed" if no open workspace maps to this session
  accountLabel: string;   // "Unattributed" if no managed account maps to this session
  models: string[];
  totals: UsageTotals;
  cost: { total: number; hasUnpriced: boolean };
  lastActive: string; // max `date` across this file's days, YYYY-MM-DD
};

export function sessionRows(
  files: FileUsage[],
  workspaceMap: Record<string, string>,
  accountMap: Record<string, string>,
  accounts: { id: string; label: string }[],
): SessionRow[]
```

Implementation: for each `FileUsage`, look up `workspaceLabel` via a new `sessionWorkspaceMap` (below); `accountLabel` via the existing `sessionAccountMap` + `accounts` label lookup (same resolution `groupUsageByAccount` already does per-file, just surfaced as a field instead of a grouping key); `models` = distinct `d.model` across `f.days`; `totals`/`cost` = `sumTotals(f.days)` / `costForDays(f.days)`; `lastActive` = `max(f.days.map(d => d.date))`.

## 2. New attribution helper — `lib/sessionWorkspaceMap.ts`

Sibling to `lib/sessionAccountMap.ts`, same traversal:

```ts
export function sessionWorkspaceMap(
  workspaces: { id: string; name: string }[],
  layouts: Record<string, WorkspaceLayout>,
): Record<string /* claudeSessionId */, string /* workspace name */> {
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

Sessions launched outside Atelier, or whose workspace has since been deleted, are absent from the map and render as "Unattributed" — same fallback convention `sessionAccountMap` already establishes.

## 3. `UsageTab.tsx` rewrite

- Machine resolution (local + SSH hosts, per-machine pending/done/error state, `MACHINE_TIMEOUT_MS`) is unchanged.
- Drop the `groupBy` ("email"/"account") toggle entirely — account becomes a plain table column.
- Body becomes a table: **Workspace · Account · Model(s) · Tokens · Est. cost · Messages · Last active**, built from `doneMachines.flatMap(m => filterFileUsage(m.files, range, now))` piped through `sessionRows`.
- Sortable columns: click a header to sort by it (asc/desc toggle on repeat click); default sort = cost desc. Sort state is local `useState<{ key: SortKey; dir: "asc"|"desc" }>`.
- New workspace filter: a `<select>`-style dropdown (reuse existing `Button`/dropdown atoms, not a new primitive) populated from `[...new Set(rows.map(r => r.workspaceLabel))]`, defaulting to "All workspaces". Purely a client-side filter over `rows`, no new fetch.
- Existing Today/7d/30d/All window buttons and the refresh button are unchanged.
- Model badges reuse `modelColor`/`modelLabel` from `lib/modelPricing.ts` as-is.

## 4. Component structure (Atomic Design)

- `UsageTab` (organism, existing file) — orchestration: machine fetch, filter/sort state, assembling `rows`.
- New molecule `SessionLedgerRow` — one table row (workspace, account, model badges, tokens, cost, messages, last-active), extracted since it's used in a loop and independently testable.
- Table header/sort-toggle button stays inline in `UsageTab` (thin enough not to warrant its own file, per the "tiny render helper" exception).

## 5. Testing

- `lib/usage.test.ts` (extends existing file): `sessionRows` — single session single model, multi-model session, unattributed workspace/account, empty `files`.
- `lib/sessionWorkspaceMap.test.ts` (new, mirrors `sessionAccountMap.test.ts`): maps a leaf's `claudeSessionId` to its workspace name; sessions with no `claudeSessionId` are omitted; multiple workspaces don't collide.
- `components/organisms/UsageTab.test.tsx` (rewritten): renders session rows instead of account cards; clicking a column header sorts ascending then descending; workspace filter narrows rows; empty state when no sessions in the window.
- `components/molecules/SessionLedgerRow.test.tsx` (new): renders all fields; unpriced model shows a "no pricing" indicator instead of a `$` figure (mirrors `costForDays`'s `hasUnpriced` flag, matching existing `UsageAccountCard` convention).

## Scope boundary / non-goals

- No per-ticket grouping/column (depends on Board Spaces, milestone 2.2.0 — not stubbed).
- No cross-machine rollup beyond what already exists (each machine's sessions already appear in the same table; no new aggregation across machines beyond simple concatenation).
- No new Rust command — this is entirely a frontend reshaping of data `read_local_usage`/`read_remote_usage` already return.
