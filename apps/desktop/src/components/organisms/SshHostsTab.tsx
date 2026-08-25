import { useState } from "react";
import { Download, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { SshHostRow } from "@/components/molecules/SshHostRow";
import { SshHostDialog } from "@/components/organisms/SshHostDialog";
import { ImportSshHostsDialog } from "@/components/organisms/ImportSshHostsDialog";
import { useSshHosts, type RegisteredSshHost } from "@/store/sshHosts";
import { useConfirm } from "@/lib/useConfirm";
import { runWithToast } from "@/lib/runWithToast";

export function SshHostsTab() {
  const hosts = useSshHosts((s) => s.hosts);
  const removeHost = useSshHosts((s) => s.removeHost);
  const { confirm, confirmDialogJsx } = useConfirm();
  const [editingHost, setEditingHost] = useState<RegisteredSshHost | undefined>(undefined);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  function openAdd() {
    setEditingHost(undefined);
    setDialogOpen(true);
  }

  function openEdit(host: RegisteredSshHost) {
    setEditingHost(host);
    setDialogOpen(true);
  }

  async function handleRemove(host: RegisteredSshHost) {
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
    <div className="flex flex-col gap-3">
      {confirmDialogJsx}
      <div className="flex items-center justify-between">
        <Eyebrow tone="section">
          SSH Hosts
        </Eyebrow>
        {hosts.length > 0 && (
          <div className="flex gap-1.5">
            <Button variant="outline" size="xs" onClick={() => setImportOpen(true)}>
              <Download className="size-3" />
              Import from SSH config
            </Button>
            <Button variant="outline" size="xs" onClick={openAdd}>
              <Plus className="size-3" />
              Add host
            </Button>
          </div>
        )}
      </div>

      {hosts.length === 0 ? (
        <div className="flex flex-col items-start gap-2">
          <p className="font-mono text-micro text-subtle-foreground">
            No remote machines yet. Import them from <code>~/.ssh/config</code>, or add one by hand.
          </p>
          <div className="flex gap-1.5">
            <Button variant="outline" size="xs" onClick={() => setImportOpen(true)}>
              <Download className="size-3" />
              Import from SSH config
            </Button>
            <Button variant="outline" size="xs" onClick={openAdd}>
              <Plus className="size-3" />
              Add host
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {hosts.map((h) => (
            <SshHostRow key={h.alias} host={h} onEdit={() => openEdit(h)} onRemove={() => void handleRemove(h)} />
          ))}
        </div>
      )}

      <SshHostDialog open={dialogOpen} onOpenChange={setDialogOpen} host={editingHost} />
      <ImportSshHostsDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
