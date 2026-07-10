import { useCallback, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UsageAccountCard } from "@/components/molecules/UsageAccountCard";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { readLocalAccount, readRemoteAccount } from "@/lib/claudeAccount";
import {
  filterDays,
  groupUsageByEmail,
  readLocalUsage,
  readRemoteUsage,
  type DayModel,
  type Window,
} from "@/lib/usage";
import { useAsyncList } from "@/lib/useAsyncList";
import type { SshHost } from "@/lib/agents";

type MachineState = {
  id: string;
  label: string;
  status: "pending" | "done" | "error";
  email: string | null;
  days: DayModel[];
};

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

  const resolveMachines = useCallback((hosts: SshHost[]) => {
    const update = (id: string, patch: Partial<MachineState>) =>
      setMachines((ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m)));

    // Each machine resolves independently so the local one (and any fast host)
    // renders immediately — a slow/cold/unreachable host never blocks the tab.
    // A backstop timeout guarantees a machine can't stay "pending" forever.
    const run = (
      id: string,
      account: Promise<{ status: string; email: string | null }>,
      usage: Promise<{ days: DayModel[] }>,
    ) =>
      withTimeout(Promise.all([account, usage]), MACHINE_TIMEOUT_MS)
        .then(([acc, u]) =>
          update(id, { status: "done", email: acc.status === "ok" ? acc.email : null, days: u.days }),
        )
        .catch(() => update(id, { status: "error", email: null, days: [] }));

    setMachines([
      { id: "local", label: "This machine", status: "pending", email: null, days: [] },
      ...hosts.map((h) => ({ id: h.alias, label: h.alias, status: "pending" as const, email: null, days: [] })),
    ]);

    void run("local", readLocalAccount(), readLocalUsage());
    for (const h of hosts) void run(h.alias, readRemoteAccount(h.alias), readRemoteUsage(h.alias));
  }, []);

  const { status: hostsStatus, reload: reloadHosts } = useAsyncList<SshHost>(
    () => invoke<SshHost[]>("read_ssh_hosts"),
    { onSettled: resolveMachines },
  );

  const now = Date.now();
  const groups = groupUsageByEmail(
    machines
      .filter((m) => m.status === "done")
      .map((m) => ({ email: m.email, days: filterDays(m.days, range, now) })),
  ).filter((g) => g.days.length > 0);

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
              <UsageAccountCard key={g.email} email={g.email} days={g.days} />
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
