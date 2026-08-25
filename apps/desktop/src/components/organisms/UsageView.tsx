import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SessionLedgerRow } from "@/components/molecules/SessionLedgerRow";
import { SortableHeader } from "@/components/molecules/SortableHeader";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { UsageStatTiles, type QuotaTileData } from "@/components/molecules/UsageStatTiles";
import { UsageTrendChart, type TrendMetric } from "@/components/organisms/UsageTrendChart";
import { UsageWorkspaceRollup } from "@/components/organisms/UsageWorkspaceRollup";
import { compareRows, type SortKey } from "@/lib/sessionRowSort";
import { readLocalAccount, readRemoteAccount } from "@/lib/claudeAccount";
import { listLocalAccounts, listRemoteAccounts, type AccountMeta } from "@/lib/claudeAccounts";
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
  sessionRows,
  readLocalUsage,
  readRemoteUsage,
  dailyTrend,
  spendComparisonToday,
  workspaceCostRollup,
  cacheHitRate,
  sumTotals,
  totalTokens,
  type DayModel,
  type FileUsage,
  type Window,
} from "@/lib/usage";
import { sessionAccountMap } from "@/lib/sessionAccountMap";
import { sessionWorkspaceMap } from "@/lib/sessionWorkspaceMap";
import { withTimeout } from "@/lib/withTimeout";
import { useWorkspaces } from "@/store/workspaces";
import { useSshHosts } from "@/store/sshHosts";
import { collectLeaves } from "@/lib/paneTree";
import { countByStatus } from "@/lib/sessionStatus";
import type { SshHost } from "@/lib/agents";

type MachineState = {
  id: string;
  label: string;
  status: "pending" | "done" | "error";
  email: string | null;
  days: DayModel[];
  files: FileUsage[];
  accounts: AccountMeta[];
  // Fetched independently of `status` (below) — a machine can be "done" for
  // usage/account purposes while its quota fetch is still pending, failed, or
  // simply unavailable (e.g. API-key-only). `null` means "not resolved yet".
  rateLimit: RateLimitStatus | null;
};

const WINDOWS: { id: Window; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "all", label: "All" },
];

const MACHINE_TIMEOUT_MS = 90_000;

export function UsageView() {
  const [machines, setMachines] = useState<MachineState[]>([]);
  // Set once per `resolveMachines` run (mount + manual refresh) rather than
  // read fresh on every render — otherwise it's a new value on every render,
  // which defeats every memo below that depends on it (they'd recompute the
  // full 30-day trend/rollup on every keystroke-level state change).
  const [now, setNow] = useState(() => Date.now());
  const [range, setRange] = useState<Window>("today");
  const [workspaceFilter, setWorkspaceFilter] = useState<string | null>(null);
  const [trendMetric, setTrendMetric] = useState<TrendMetric>("cost");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "cost", dir: "desc" });
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useWorkspaces((s) => s.layouts);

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

    // Deliberately independent of `run` above: the OAuth usage endpoint is
    // undocumented and can fail on its own without that meaning the machine
    // itself is unreachable, so a quota failure never flips `status` to
    // "error" or blocks the session table from rendering. The timeout→
    // "unavailable" mapping lives in `resolveRateLimit` (rateLimits.ts),
    // where it's unit-tested directly.
    const runRateLimit = (id: string, rateLimit: Promise<RateLimitStatus>) =>
      resolveRateLimit(rateLimit, MACHINE_TIMEOUT_MS).then((rl) => update(id, { rateLimit: rl }));

    setMachines([
      {
        id: "local", label: "This machine", status: "pending", email: null,
        days: [], files: [], accounts: [], rateLimit: null,
      },
      ...hosts.map((h) => ({
        id: h.alias, label: h.alias, status: "pending" as const, email: null,
        days: [], files: [], accounts: [], rateLimit: null,
      })),
    ]);

    void run("local", readLocalAccount(), readLocalUsage(), listLocalAccounts());
    void runRateLimit("local", readLocalRateLimits());
    for (const h of hosts) {
      void run(h.alias, readRemoteAccount(h.alias), readRemoteUsage(h.alias), listRemoteAccounts(h.alias));
      void runRateLimit(h.alias, readRemoteRateLimits(h.alias));
    }
  }, []);

  const hosts = useSshHosts((s) => s.hosts);
  useEffect(() => resolveMachines(hosts), [hosts, resolveMachines]);

  const doneMachines = useMemo(() => machines.filter((m) => m.status === "done"), [machines]);
  const allDays = useMemo(() => doneMachines.flatMap((m) => m.days), [doneMachines]);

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

  const filteredRows = workspaceFilter ? rows.filter((r) => r.workspaceLabel === workspaceFilter) : rows;

  const sortedRows = [...filteredRows].sort((a, b) => {
    const cmp = compareRows(a, b, sort.key);
    return sort.dir === "asc" ? cmp : -cmp;
  });

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

  const rollup = useMemo(() => workspaceCostRollup(rows), [rows]);
  const trendDays = useMemo(() => dailyTrend(allDays, now, 30), [allDays, now]);
  const spend = useMemo(() => spendComparisonToday(allDays, now), [allDays, now]);
  const todayTotals = useMemo(() => sumTotals(filterDays(allDays, "today", now)), [allDays, now]);

  const quotaSummary = useMemo(
    () => tightestQuotaAcross(machines.map((m) => m.rateLimit).filter((r): r is RateLimitStatus => r !== null)),
    [machines],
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
  const errored = machines.filter((m) => m.status === "error").length;

  return (
    <div className="relative flex h-full w-full flex-col overflow-y-auto px-12 py-10">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <div className="flex items-center justify-between">
          <h1 className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">Usage</h1>
          <Button variant="outline" size="icon-xs" onClick={() => resolveMachines(hosts)} aria-label="Refresh usage">
            <RefreshCw className={`size-3 ${pending > 0 ? "animate-spin" : ""}`} />
          </Button>
        </div>

        <UsageStatTiles
          spendToday={spend.today}
          spendPctChange={spend.pctChange}
          tokensToday={totalTokens(todayTotals)}
          cacheHitRatePct={cacheHitRate(todayTotals)}
          quota={quota}
          activeSessions={workingSessions + blockedSessions}
          workingSessions={workingSessions}
          blockedSessions={blockedSessions}
        />

        <UsageTrendChart days={trendDays} metric={trendMetric} onMetricChange={setTrendMetric} />

        <UsageWorkspaceRollup rollup={rollup} selected={workspaceFilter} onSelect={setWorkspaceFilter} />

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
        </div>

        {machines.length === 0 ? (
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
                    <th className="px-2 py-1.5 text-left font-mono text-micro tracking-[0.1em] text-muted-foreground uppercase">
                      Model(s)
                    </th>
                    <SortableHeader
                      label="Tokens"
                      active={sort.key === "tokens"}
                      dir={sort.dir}
                      onClick={() => toggleSort("tokens")}
                      align="right"
                    />
                    <SortableHeader
                      label="Est. cost"
                      active={sort.key === "cost"}
                      dir={sort.dir}
                      onClick={() => toggleSort("cost")}
                      align="right"
                    />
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
                    <SessionLedgerRow key={`${r.sessionId}-${i}`} row={r} />
                  ))}
                </tbody>
              </table>
            )}

            {pending > 0 && (
              <p className="px-1 py-2 font-mono text-micro text-subtle-foreground">
                Loading {pending} machine{pending > 1 ? "s" : ""}…
              </p>
            )}
            {pending === 0 && sortedRows.length === 0 && (
              <p className="px-1 py-3 font-mono text-micro text-subtle-foreground">No usage in this window.</p>
            )}
            {errored > 0 && (
              <p className="px-1 font-mono text-micro text-destructive">
                {errored} machine{errored > 1 ? "s" : ""} unreachable.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
