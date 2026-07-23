import { useCallback, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SessionLedgerRow } from "@/components/molecules/SessionLedgerRow";
import { SortableHeader } from "@/components/molecules/SortableHeader";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { MachineRateLimitBadge } from "@/components/molecules/MachineRateLimitBadge";
import { compareRows, type SortKey } from "@/lib/sessionRowSort";
import { readLocalAccount, readRemoteAccount } from "@/lib/claudeAccount";
import { listLocalAccounts, listRemoteAccounts, type AccountMeta } from "@/lib/claudeAccounts";
import {
  readLocalRateLimits,
  readRemoteRateLimits,
  hasRenderableQuota,
  resolveRateLimit,
  type RateLimitStatus,
} from "@/lib/rateLimits";
import {
  filterFileUsage,
  sessionRows,
  readLocalUsage,
  readRemoteUsage,
  type DayModel,
  type FileUsage,
  type Window,
} from "@/lib/usage";
import { sessionAccountMap } from "@/lib/sessionAccountMap";
import { sessionWorkspaceMap } from "@/lib/sessionWorkspaceMap";
import { useAsyncList } from "@/lib/useAsyncList";
import { withTimeout } from "@/lib/withTimeout";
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

const ALL_WORKSPACES = "__all_workspaces__";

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
  const rateLimitBadges = machines.filter((m) => hasRenderableQuota(m.rateLimit));

  return (
    <div className="flex flex-col gap-3">
      {rateLimitBadges.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          {rateLimitBadges.map((m) => (
            <MachineRateLimitBadge key={m.id} label={m.label} status={m.rateLimit} />
          ))}
        </div>
      )}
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
