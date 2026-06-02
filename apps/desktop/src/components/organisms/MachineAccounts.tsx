import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MachineAccountRow } from "@/components/molecules/MachineAccountRow";
import {
  errorAccount,
  readLocalAccount,
  readRemoteAccount,
  type ClaudeAccount,
  type MachineRow,
} from "@/lib/claudeAccount";

export function MachineAccounts() {
  const [rows, setRows] = useState<MachineRow[]>([]);

  const resolve = useCallback(async () => {
    const hosts = await invoke<{ alias: string }[]>("read_ssh_hosts");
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

  useEffect(() => {
    void resolve();
  }, [resolve]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          Machines
        </span>
        <Button variant="outline" size="icon-xs" onClick={() => void resolve()} aria-label="Refresh machines">
          <RefreshCw className="size-3" />
        </Button>
      </div>
      <div className="flex flex-col">
        {rows.map((row) => (
          <MachineAccountRow key={row.id} row={row} />
        ))}
      </div>
    </div>
  );
}
