// apps/desktop/src/components/organisms/MachineAccounts.tsx
import { useCallback, useEffect, useState } from "react";
import { Download, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { MachineCard } from "@/components/organisms/MachineCard";
import { SshHostDialog } from "@/components/organisms/SshHostDialog";
import { ImportSshHostsDialog } from "@/components/organisms/ImportSshHostsDialog";
import {
  errorAccount,
  readLocalAccount,
  readRemoteAccount,
  type ClaudeAccount,
  type MachineRow,
} from "@/lib/claudeAccount";
import { useSshHosts, type RegisteredSshHost } from "@/store/sshHosts";
import { useConfirm } from "@/lib/useConfirm";
import { runWithToast } from "@/lib/runWithToast";

export function MachineAccounts() {
  const hosts = useSshHosts((s) => s.hosts);
  const removeHost = useSshHosts((s) => s.removeHost);
  const [rows, setRows] = useState<MachineRow[]>([]);
  const { confirm, confirmDialogJsx } = useConfirm();
  const [editingHost, setEditingHost] = useState<RegisteredSshHost | undefined>(undefined);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const resolveAccounts = useCallback(() => {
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
  }, [hosts]);

  useEffect(resolveAccounts, [resolveAccounts]);

  function openAddHost() {
    setEditingHost(undefined);
    setDialogOpen(true);
  }

  function openEditHost(host: RegisteredSshHost) {
    setEditingHost(host);
    setDialogOpen(true);
  }

  async function handleRemoveHost(host: RegisteredSshHost) {
    const ok = await confirm({
      title: "Remove SSH host?",
      description: `Workspaces on ${host.alias} will no longer be reachable.`,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    await runWithToast(() => removeHost(host.alias), "SSH host removed", "Could not remove SSH host");
  }

  return (
    <div className="flex flex-col gap-2">
      {confirmDialogJsx}
      <div className="flex items-center justify-between">
        <Eyebrow tone="section">Machines</Eyebrow>
        <div className="flex gap-1.5">
          <Button variant="outline" size="xs" onClick={() => setImportOpen(true)}>
            <Download className="size-3" />
            Import from SSH config
          </Button>
          <Button variant="outline" size="xs" onClick={openAddHost}>
            <Plus className="size-3" />
            Add host
          </Button>
          <Button variant="outline" size="icon-xs" onClick={resolveAccounts} aria-label="Refresh machines">
            <RefreshCw className="size-3" />
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {rows.map((row) => {
          const host = hosts.find((h) => h.alias === row.id);
          return (
            <MachineCard
              key={row.id}
              row={row}
              host={host}
              onEditHost={host ? () => openEditHost(host) : undefined}
              onRemoveHost={host ? () => void handleRemoveHost(host) : undefined}
            />
          );
        })}
      </div>

      <SshHostDialog open={dialogOpen} onOpenChange={setDialogOpen} host={editingHost} />
      <ImportSshHostsDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
