import { useState } from "react";
import { Download, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SshHostRow } from "@/components/molecules/SshHostRow";
import { SshHostDialog } from "@/components/organisms/SshHostDialog";
import { ImportSshHostsDialog } from "@/components/organisms/ImportSshHostsDialog";
import { useSshHosts, type RegisteredSshHost } from "@/store/sshHosts";

export function SshHostsTab() {
  const hosts = useSshHosts((s) => s.hosts);
  const removeHost = useSshHosts((s) => s.removeHost);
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

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          SSH Hosts
        </span>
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

      {hosts.length === 0 ? (
        <p className="font-mono text-[10px] text-muted-foreground/50">No remote hosts registered yet.</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {hosts.map((h) => (
            <SshHostRow key={h.alias} host={h} onEdit={() => openEdit(h)} onRemove={() => void removeHost(h.alias)} />
          ))}
        </div>
      )}

      <SshHostDialog open={dialogOpen} onOpenChange={setDialogOpen} host={editingHost} />
      <ImportSshHostsDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
