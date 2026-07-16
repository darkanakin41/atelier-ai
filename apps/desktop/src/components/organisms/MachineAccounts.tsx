import { useCallback, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MachineAccountRow } from "@/components/molecules/MachineAccountRow";
import { ManagedAccountsSection } from "@/components/molecules/ManagedAccountsSection";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import {
  errorAccount,
  readLocalAccount,
  readRemoteAccount,
  type ClaudeAccount,
  type MachineRow,
} from "@/lib/claudeAccount";
import { useAsyncList } from "@/lib/useAsyncList";
import type { SshHost } from "@/lib/agents";

export function MachineAccounts() {
  const [rows, setRows] = useState<MachineRow[]>([]);

  const resolveAccounts = useCallback((hosts: SshHost[]) => {
    setRows([
      { id: "local", label: "This machine", state: "pending", account: null },
      ...hosts.map((h) => ({ id: h.alias, label: h.alias, state: "pending" as const, account: null })),
    ]);

    const update = (id: string, account: ClaudeAccount) =>
      setRows((rs) => rs.map((r) => (r.id === id ? { ...r, state: "resolved", account } : r)));

    readLocalAccount()
      .then((a) => update("local", a))
      .catch((e) => update("local", errorAccount(String(e))));

    for (const h of hosts) {
      readRemoteAccount(h.alias)
        .then((a) => update(h.alias, a))
        .catch((e) => update(h.alias, errorAccount(String(e))));
    }
  }, []);

  const { status, reload } = useAsyncList<SshHost>(() => invoke<SshHost[]>("read_ssh_hosts"), {
    onSettled: resolveAccounts,
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          Machines
        </span>
        <Button variant="outline" size="icon-xs" onClick={reload} aria-label="Refresh machines">
          <RefreshCw className="size-3" />
        </Button>
      </div>
      {status === "loading" && rows.length === 0 && (
        <div className="flex justify-center py-2">
          <LoadingSpinner className="size-4" />
        </div>
      )}
      {status === "error" && (
        <ErrorBanner message="Failed to load remote machines — showing this machine only." onDismiss={reload} />
      )}
      <div className="flex flex-col gap-1">
        {rows.map((row) => (
          <div key={row.id} className="flex flex-col gap-1">
            <MachineAccountRow row={row} />
            <ManagedAccountsSection host={row.id === "local" ? undefined : row.id} />
          </div>
        ))}
      </div>
    </div>
  );
}
