import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UsageAccountCard } from "@/components/molecules/UsageAccountCard";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { readLocalAccount, readRemoteAccount } from "@/lib/claudeAccount";
import { listLocalAccounts, listRemoteAccounts, type AccountMeta } from "@/lib/claudeAccounts";
import {
  filterDays,
  filterFileUsage,
  groupUsageByEmail,
  groupUsageByAccount,
  readLocalUsage,
  readRemoteUsage,
  type DayModel,
  type FileUsage,
  type Window,
} from "@/lib/usage";
import { sessionAccountMap } from "@/lib/sessionAccountMap";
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

type GroupBy = "email" | "account";

const WINDOWS: { id: Window; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "all", label: "All" },
];

const MACHINE_TIMEOUT_MS = 90_000;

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
  const [groupBy, setGroupBy] = useState<GroupBy>("email");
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
  const hasManagedAccounts = doneMachines.some((m) => m.accounts.length > 0);
  const settled = machines.length > 0 && machines.every((m) => m.status !== "pending");

  // If every managed account disappears while viewing "By account", the toggle
  // that would switch back is gone — fall back to "By email" so the user isn't
  // stranded in an Unattributed-only view. Only fire once the machine list has
  // settled: mid-refresh, every machine is briefly "pending" (so
  // hasManagedAccounts is transiently false), and reacting to that would drop
  // the user's grouping choice even though no account was actually removed.
  useEffect(() => {
    if (settled && !hasManagedAccounts && groupBy === "account") setGroupBy("email");
  }, [settled, hasManagedAccounts, groupBy]);

  const groups: { key: string; label: string; days: DayModel[] }[] =
    groupBy === "account"
      ? groupUsageByAccount(
          doneMachines.flatMap((m) => filterFileUsage(m.files, range, now)),
          sessionAccountMap(workspaces, layouts),
          doneMachines.flatMap((m) => m.accounts),
        )
          .filter((g) => g.days.length > 0)
          .map((g) => ({ key: g.accountId, label: g.accountLabel, days: g.days }))
      : groupUsageByEmail(
          doneMachines.map((m) => ({ email: m.email, days: filterDays(m.days, range, now) })),
        )
          .filter((g) => g.days.length > 0)
          .map((g) => ({ key: g.email, label: g.email, days: g.days }));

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
        <Button variant="outline" size="icon-xs" onClick={reloadHosts} aria-label="Refresh usage">
          <RefreshCw className={`size-3 ${pending > 0 ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {hasManagedAccounts && (
        <div className="flex items-center gap-1.5">
          <div className="flex gap-1">
            <Button
              variant={groupBy === "email" ? "default" : "outline"}
              size="xs"
              onClick={() => setGroupBy("email")}
            >
              By email
            </Button>
            <Button
              variant={groupBy === "account" ? "default" : "outline"}
              size="xs"
              onClick={() => setGroupBy("account")}
            >
              By account
            </Button>
          </div>
          {groupBy === "account" && (
            <span
              className="font-mono text-[9px] text-muted-foreground/40"
              title="Attribution is per Claude session (whichever account was active when a session was launched), not per message. Sessions started outside Atelier, or where the account wasn't selected before launch, appear as Unattributed."
            >
              per-session estimate
            </span>
          )}
        </div>
      )}

      {hostsStatus === "error" && (
        <ErrorBanner
          message="Failed to load remote machines — showing this machine only."
          onDismiss={reloadHosts}
        />
      )}

      <div className="flex flex-col gap-2">
        {hostsStatus === "loading" && machines.length === 0 ? (
          <div className="flex justify-center py-2">
            <LoadingSpinner className="size-4" />
          </div>
        ) : (
          <>
            {groups.map((g) => (
              <UsageAccountCard key={g.key} email={g.label} days={g.days} />
            ))}

            {pending > 0 && (
              <p className="px-1 py-2 font-mono text-[10px] text-muted-foreground/30">
                Loading {pending} machine{pending > 1 ? "s" : ""}…
              </p>
            )}
            {pending === 0 && groups.length === 0 && (
              <p className="px-1 py-3 font-mono text-[10px] text-muted-foreground/30">No usage in this window.</p>
            )}
            {errored > 0 && (
              <p className="px-1 font-mono text-[9px] text-destructive/50">
                {errored} machine{errored > 1 ? "s" : ""} unreachable.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
