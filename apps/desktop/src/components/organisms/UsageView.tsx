import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Info, ChevronUp, ChevronDown, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { EmptyState } from "@/components/atoms/EmptyState";
import { BackLink } from "@/components/atoms/BackLink";
import { PageHeader } from "@/components/molecules/PageHeader";
import { SessionLedgerRow } from "@/components/molecules/SessionLedgerRow";
import { SortableHeader } from "@/components/molecules/SortableHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { UsageStatTiles, type QuotaTileData } from "@/components/molecules/UsageStatTiles";
import { BudgetMeter } from "@/components/molecules/BudgetMeter";
import { UsageTrendChart, type TrendMetric } from "@/components/organisms/UsageTrendChart";
import { UsageWorkspaceRollup } from "@/components/organisms/UsageWorkspaceRollup";
import { compareRows, type SortKey } from "@/lib/sessionRowSort";
import { readLocalAccount, readRemoteAccount } from "@/lib/claudeAccount";
import { hostKeyFor, type ClaudeProfile } from "@/lib/claudeProfiles";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import {
  readLocalRateLimits,
  readRemoteRateLimits,
  resolveRateLimit,
  tightestQuotaAcross,
  formatResetsAt,
  type RateLimitStatus,
} from "@/lib/rateLimits";
import {
  filterDays,
  filterFileUsage,
  previousWindowDays,
  periodDelta,
  sessionRows,
  readLocalUsage,
  readRemoteUsage,
  dailyTrend,
  workspaceCostRollup,
  cacheHitRate,
  costForDays,
  sumTotals,
  totalTokens,
  fmtTokens,
  fmtCost,
  WINDOW_LABELS,
  type DayModel,
  type FileUsage,
  type Window,
} from "@/lib/usage";
import { sessionAccountMap } from "@/lib/sessionAccountMap";
import { sessionWorkspaceMap } from "@/lib/sessionWorkspaceMap";
import { withTimeout } from "@/lib/withTimeout";
import { formatRelativeTime } from "@/lib/time";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { useWorkspaces } from "@/store/workspaces";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";
import { collectLeaves } from "@/lib/paneTree";
import { countByStatus } from "@/lib/sessionStatus";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SshHost } from "@/lib/agents";

type MachineState = {
  id: string;
  label: string;
  status: "pending" | "done" | "error";
  email: string | null;
  days: DayModel[];
  files: FileUsage[];
  accounts: ClaudeProfile[];
  // Fetched independently of `status` (below) — a machine can be "done" for
  // usage/account purposes while its quota fetches are still pending, failed, or
  // simply unavailable (e.g. API-key-only). One entry per resolved login: the
  // host default plus each Claude account, each with its own quota.
  rateLimits: RateLimitStatus[];
};

const WINDOWS: { id: Window; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "month", label: "This month" },
];

const MACHINE_TIMEOUT_MS = 90_000;

type Props = {
  onClose: () => void;
  onOpenWorkspace?: (workspaceId: string) => void;
};

export function UsageView({ onClose, onOpenWorkspace }: Props) {
  const [machines, setMachines] = useState<MachineState[]>([]);
  // Set once per `resolveMachines` run (mount + manual refresh) rather than
  // read fresh on every render — otherwise it's a new value on every render,
  // which defeats every memo below that depends on it (they'd recompute the
  // full 30-day trend/rollup on every keystroke-level state change).
  const [now, setNow] = useState(() => Date.now());
  const [range, setRange] = useState<Window>("today");
  const [workspaceFilter, setWorkspaceFilter] = useState<string | null>(null);
  const [machineFilter, setMachineFilter] = useState<string | null>(null);
  const [trendMetric, setTrendMetric] = useState<TrendMetric>("cost");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "cost", dir: "desc" });
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useWorkspaces((s) => s.layouts);

  const openWorkspaceByLabel = useCallback(
    (label: string) => {
      if (!onOpenWorkspace) return;
      const workspace = workspaces.find((w) => w.name === label);
      if (workspace) onOpenWorkspace(workspace.id);
    },
    [onOpenWorkspace, workspaces],
  );

  const resolveMachines = useCallback((hosts: SshHost[]) => {
    setNow(Date.now());
    const update = (id: string, patch: Partial<MachineState>) =>
      setMachines((ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m)));

    // Each machine resolves independently so the local one (and any fast host)
    // renders immediately — a slow/cold/unreachable host never blocks the tab.
    // A backstop timeout guarantees a machine can't stay "pending" forever.
    const run = (
      id: string,
      account: Promise<{ status: string; email: string | null }>,
      usage: Promise<{ days: DayModel[]; files: FileUsage[] }>,
    ) =>
      withTimeout(Promise.all([account, usage]), MACHINE_TIMEOUT_MS)
        .then(([acc, u]) =>
          update(id, {
            status: "done",
            email: acc.status === "ok" ? acc.email : null,
            days: u.days,
            files: u.files,
          }),
        )
        .catch(() => update(id, { status: "error", email: null, days: [], files: [] }));

    // Deliberately independent of `run` above: the OAuth usage endpoint is
    // undocumented and can fail on its own without that meaning the machine
    // itself is unreachable, so a quota failure never flips `status` to
    // "error" or blocks the session table from rendering. The timeout→
    // "unavailable" mapping lives in `resolveRateLimit` (rateLimits.ts),
    // where it's unit-tested directly.
    const runRateLimit = (id: string, rateLimit: Promise<RateLimitStatus>) =>
      resolveRateLimit(rateLimit, MACHINE_TIMEOUT_MS).then((rl) =>
        setMachines((ms) => ms.map((m) => (m.id === id ? { ...m, rateLimits: [...m.rateLimits, rl] } : m))),
      );

    // A snapshot: accounts added while the tab is open show up on refresh.
    const profiles = useClaudeAccounts.getState().profiles;
    const accountsOf = (remoteHost?: string) => profiles[hostKeyFor(remoteHost)] ?? [];

    setMachines([
      {
        id: "local", label: "This machine", status: "pending", email: null,
        days: [], files: [], accounts: accountsOf(), rateLimits: [],
      },
      ...hosts.map((h) => ({
        id: h.alias, label: h.alias, status: "pending" as const, email: null,
        days: [], files: [], accounts: accountsOf(h.alias), rateLimits: [],
      })),
    ]);

    const localDirs = accountsOf().map((p) => p.configDir);
    void run("local", readLocalAccount(), readLocalUsage(localDirs));
    for (const dir of [undefined, ...localDirs]) void runRateLimit("local", readLocalRateLimits(dir));
    for (const h of hosts) {
      const dirs = accountsOf(h.alias).map((p) => p.configDir);
      void run(h.alias, readRemoteAccount(h.alias), readRemoteUsage(h.alias, dirs));
      for (const dir of [undefined, ...dirs]) void runRateLimit(h.alias, readRemoteRateLimits(h.alias, dir));
    }
  }, []);

  const hosts = useSshHosts((s) => s.hosts);
  useEffect(() => resolveMachines(hosts), [hosts, resolveMachines]);

  const doneMachines = useMemo(() => machines.filter((m) => m.status === "done"), [machines]);
  const scopedDoneMachines = useMemo(
    () => (machineFilter ? doneMachines.filter((m) => m.label === machineFilter) : doneMachines),
    [doneMachines, machineFilter],
  );
  const scopedMachines = useMemo(
    () => (machineFilter ? machines.filter((m) => m.label === machineFilter) : machines),
    [machines, machineFilter],
  );
  const allDays = useMemo(() => scopedDoneMachines.flatMap((m) => m.days), [scopedDoneMachines]);

  // Which machine ran each session (#355's Machine column) and, when it ran
  // without a managed account, the OS-level Claude email for that machine
  // (#360) — both keyed by transcript sessionId so they survive the
  // per-machine files getting flattened together below.
  const machineLabelBySession = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of doneMachines) {
      for (const f of m.files) if (f.sessionId) map[f.sessionId] = m.label;
    }
    return map;
  }, [doneMachines]);
  const machineEmailBySession = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of doneMachines) {
      if (!m.email) continue;
      for (const f of m.files) if (f.sessionId) map[f.sessionId] = m.email;
    }
    return map;
  }, [doneMachines]);

  const rows = useMemo(
    () =>
      sessionRows(
        doneMachines.flatMap((m) => filterFileUsage(m.files, range, now)),
        sessionWorkspaceMap(workspaces, layouts),
        sessionAccountMap(workspaces, layouts),
        doneMachines.flatMap((m) => m.accounts),
        machineEmailBySession,
        machineLabelBySession,
      ),
    [doneMachines, range, now, workspaces, layouts, machineEmailBySession, machineLabelBySession],
  );

  const filteredRows = rows.filter(
    (r) =>
      (!workspaceFilter || r.workspaceLabel === workspaceFilter) &&
      (!machineFilter || r.machineLabel === machineFilter),
  );

  const sortedRows = [...filteredRows].sort((a, b) => {
    const cmp = compareRows(a, b, sort.key);
    return sort.dir === "asc" ? cmp : -cmp;
  });

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

  // Sticky totals row (#355) — sums over exactly what's rendered below
  // (post window-filter, post workspace-filter), so it always matches the
  // ledger on screen.
  const ledgerTotals = sortedRows.reduce(
    (acc, r) => ({
      tokens: acc.tokens + totalTokens(r.totals),
      cost: acc.cost + r.cost.total,
      messages: acc.messages + r.totals.messages,
    }),
    { tokens: 0, cost: 0, messages: 0 },
  );

  const rollup = useMemo(() => workspaceCostRollup(filteredRows), [filteredRows]);
  const trendDays = useMemo(() => dailyTrend(allDays, now, 30), [allDays, now]);

  // #358 — every stat tile leads with the selected range (not always
  // "today") and compares against the equivalent preceding period.
  const rangeDays = useMemo(() => filterDays(allDays, range, now), [allDays, range, now]);
  const prevRangeDays = useMemo(() => previousWindowDays(allDays, range, now), [allDays, range, now]);
  const spend = useMemo(() => periodDelta(rangeDays, prevRangeDays, (ds) => costForDays(ds).total), [rangeDays, prevRangeDays]);
  const tokens = useMemo(
    () => periodDelta(rangeDays, prevRangeDays, (ds) => totalTokens(sumTotals(ds))),
    [rangeDays, prevRangeDays],
  );
  const rangeTotals = useMemo(() => sumTotals(rangeDays), [rangeDays]);

  const plan = useSettings((s) => s.billingPlan);
  const usageBudgetUsd = useSettings((s) => s.usageBudgetUsd);
  const monthSpend = useMemo(() => costForDays(filterDays(allDays, "month", now)).total, [allDays, now]);

  useEscapeToClose(onClose);

  const quotaSummary = useMemo(
    () => tightestQuotaAcross(scopedMachines.flatMap((m) => m.rateLimits)),
    [scopedMachines],
  );
  const quota: QuotaTileData | null = quotaSummary
    ? { percent: quotaSummary.percent, windowLabel: quotaSummary.windowLabel, resetsText: formatResetsAt(quotaSummary.resetsAt) }
    : null;

  const allLeaves = useMemo(
    () => Object.values(layouts).flatMap((l) => collectLeaves(l.root).map((leaf) => leaf.session)),
    [layouts],
  );
  const workingSessions = countByStatus(allLeaves, "working");
  const blockedSessions = countByStatus(allLeaves, "blocked");

  const pending = machines.filter((m) => m.status === "pending").length;
  const erroredMachines = machines.filter((m) => m.status === "error");
  const errored = erroredMachines.length;
  const erroredLabels = erroredMachines.map((m) => (m.id === "local" ? "this machine" : m.label));
  // Mount and refresh both reset every machine to pending — keep the skeleton
  // until one settles instead of flashing zeroed tiles and an empty ledger.
  const initialLoading = doneMachines.length === 0 && errored === 0;

  return (
    <div className="relative flex h-full w-full flex-col overflow-y-auto px-12 py-10">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <BackLink onClick={onClose} />
        <PageHeader
          eyebrow="Account"
          title="Usage"
          meta={
            <>
              <span>Tokens, cost and quota across every machine.</span>
              <span data-testid="usage-freshness" className="text-subtle-foreground">
                Updated {formatRelativeTime(now)} ·{" "}
                {machineFilter ?? (doneMachines.length > 1 ? "all machines" : "this machine")}
              </span>
            </>
          }
          actions={
            <Button variant="outline" size="icon-xs" onClick={() => resolveMachines(hosts)} aria-label="Refresh usage">
              <RefreshCw className={`size-3 ${pending > 0 ? "animate-spin" : ""}`} />
            </Button>
          }
        />

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Machine scope">
          <span className="mr-1 font-mono text-micro uppercase tracking-[0.14em] text-subtle-foreground">Machine</span>
          <Button
            variant={machineFilter === null ? "secondary" : "ghost"}
            size="xs"
            aria-pressed={machineFilter === null}
            onClick={() => { setMachineFilter(null); setWorkspaceFilter(null); }}
          >
            All machines
          </Button>
          {doneMachines.map((m) => (
            <Button
              key={m.id}
              variant={machineFilter === m.label ? "secondary" : "ghost"}
              size="xs"
              aria-pressed={machineFilter === m.label}
              onClick={() => { setMachineFilter(m.label); setWorkspaceFilter(null); }}
            >
              {m.label}
            </Button>
          ))}
        </div>

        {initialLoading ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="usage-stat-skeletons" aria-hidden="true">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="flex flex-col gap-1.5 rounded-lg border border-border/50 bg-card/40 p-3">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-6 w-24" />
                <Skeleton className="h-3 w-32" />
              </div>
            ))}
          </div>
        ) : (
          <UsageStatTiles
            plan={plan}
            spend={spend}
            tokens={tokens}
            cacheHitRatePct={cacheHitRate(rangeTotals)}
            quota={quota}
            activeSessions={workingSessions + blockedSessions}
            workingSessions={workingSessions}
            blockedSessions={blockedSessions}
            partialLabels={erroredLabels}
          />
        )}

        {usageBudgetUsd > 0 && <BudgetMeter spent={monthSpend} budget={usageBudgetUsd} now={now} />}

        <UsageTrendChart days={trendDays} metric={trendMetric} onMetricChange={setTrendMetric} />

        {rollup.length > 0 ? (
          <UsageWorkspaceRollup rollup={rollup} selected={workspaceFilter} onSelect={setWorkspaceFilter} />
        ) : (
          !initialLoading && (
            <div className="flex flex-col gap-2">
              <span className="font-mono text-xs tracking-[0.1em] text-muted-foreground uppercase">Cost by workspace</span>
              <EmptyState
                icon={FolderOpen}
                title="No cost recorded in this range"
                description="Run a session in a workspace and its cost will appear here."
                action={
                  workspaces[0] && onOpenWorkspace
                    ? { label: "Open a workspace", onClick: () => onOpenWorkspace(workspaces[0].id) }
                    : undefined
                }
                className="py-6"
              />
            </div>
          )
        )}

        <div className="flex items-center justify-between">
          <div className="flex gap-1">
            {WINDOWS.map((w) => (
              <Button
                key={w.id}
                variant={range === w.id ? "default" : "outline"}
                aria-pressed={range === w.id}
                size="xs"
                onClick={() => setRange(w.id)}
              >
                {w.label}
              </Button>
            ))}
          </div>
        </div>

        {initialLoading ? (
          <div className="flex flex-col gap-2">
            <p role="status" className="sr-only">
              Loading usage…
            </p>
            <table data-testid="usage-ledger-skeletons" aria-hidden="true" className="w-full border-collapse">
              <tbody>
                {Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} className="border-b border-border/50">
                    <td className="px-1 py-1.5">
                      <Skeleton className="size-3 rounded-sm" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Skeleton className="h-3 w-20" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Skeleton className="h-3 w-24" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Skeleton className="h-3 w-16" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Skeleton className="h-3 w-28" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Skeleton className="ml-auto h-3 w-12" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Skeleton className="ml-auto h-3 w-14" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Skeleton className="ml-auto h-3 w-6" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Skeleton className="h-3 w-16" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {sortedRows.length > 0 && (
              <table data-testid="usage-ledger" className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-border/50">
                    <th className="px-1 py-1.5" aria-hidden="true" />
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
                    <th className="px-2 py-1.5 text-left font-mono text-xs tracking-[0.1em] text-muted-foreground uppercase">
                      Machine
                    </th>
                    <th className="px-2 py-1.5 text-left font-mono text-xs tracking-[0.1em] text-muted-foreground uppercase">
                      Model(s)
                    </th>
                    <SortableHeader
                      label="Tokens"
                      active={sort.key === "tokens"}
                      dir={sort.dir}
                      onClick={() => toggleSort("tokens")}
                      align="right"
                    />
                    <th
                      className="px-2 py-1.5 text-right"
                      aria-sort={sort.key === "cost" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                    >
                      <div className="flex items-center justify-end gap-1">
                        <Eyebrow
                          as="button"
                          type="button"
                          tone="field"
                          onClick={() => toggleSort("cost")}
                          className="inline-flex flex-row-reverse items-center gap-0.5 rounded-sm hover:text-foreground"
                        >
                          Est. cost
                          {sort.key === "cost" && (sort.dir === "asc" ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />)}
                        </Eyebrow>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Info className="size-3 text-subtle-foreground" aria-label="How cost is estimated" />
                          </TooltipTrigger>
                          <TooltipContent>
                            Estimated from public per-token list prices. Excludes web search, tool use, and long-context surcharges.
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </th>
                    <SortableHeader
                      label="Messages"
                      active={sort.key === "messages"}
                      dir={sort.dir}
                      onClick={() => toggleSort("messages")}
                      align="right"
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
                    <SessionLedgerRow
                      key={`${r.sessionId}-${i}`}
                      row={r}
                      plan={plan}
                      shareOfCost={ledgerTotals.cost > 0 ? r.cost.total / ledgerTotals.cost : 0}
                      onOpenWorkspaceLabel={onOpenWorkspace ? openWorkspaceByLabel : undefined}
                    />
                  ))}
                </tbody>
                <tfoot className="sticky bottom-0 bg-card">
                  <tr className="border-t border-border font-semibold">
                    <td className="px-1 py-1.5" aria-hidden="true" />
                    <td className="px-2 py-1.5 font-mono text-xs text-muted-foreground uppercase" colSpan={4}>
                      Total
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-xs tabular-nums text-foreground">
                      {fmtTokens(ledgerTotals.tokens)}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-xs tabular-nums text-foreground">
                      {fmtCost(ledgerTotals.cost)}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-xs tabular-nums text-foreground">
                      {ledgerTotals.messages}
                    </td>
                    <td className="px-2 py-1.5" aria-hidden="true" />
                  </tr>
                </tfoot>
              </table>
            )}

            {pending > 0 && (
              <p className="px-1 py-2 font-mono text-xs text-subtle-foreground">
                Loading {pending} machine{pending > 1 ? "s" : ""}…
              </p>
            )}
            {pending === 0 && sortedRows.length === 0 && (
              <p className="px-1 py-3 font-mono text-xs text-subtle-foreground">
                {range === "today" ? "No sessions ran today." : `No sessions ran in ${WINDOW_LABELS[range]}.`}
              </p>
            )}
            {errored > 0 && (
              <p className="px-1 font-mono text-xs text-destructive">
                Couldn't reach {erroredLabels.join(", ")} — totals below exclude them.{" "}
                <button type="button" className="underline" onClick={() => resolveMachines(hosts)}>
                  Retry
                </button>
              </p>
            )}
          </div>
        )}

        {machineFilter && (
          <p className="font-mono text-xs text-subtle-foreground">
            Ledger and totals scoped to {machineFilter}.
          </p>
        )}
      </div>
    </div>
  );
}
