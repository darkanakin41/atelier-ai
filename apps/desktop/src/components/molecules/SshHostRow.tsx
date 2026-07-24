import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RegisteredSshHost } from "@/store/sshHosts";

type Props = {
  host: RegisteredSshHost;
  onEdit: () => void;
  onRemove: () => void;
};

export function SshHostRow({ host, onEdit, onRemove }: Props) {
  return (
    <div className="flex items-center justify-between gap-2 rounded border border-border/40 px-2 py-1.5">
      <div className="flex flex-col">
        <span className="font-mono text-xs">{host.alias}</span>
        <span className="font-mono text-[10px] text-muted-foreground/60">
          {host.user ? `${host.user}@` : ""}
          {host.hostname}
          {host.port ? `:${host.port}` : ""}
        </span>
      </div>
      <div className="flex gap-1">
        <Button variant="ghost" size="icon-xs" onClick={onEdit} aria-label={`Edit ${host.alias}`}>
          <Pencil className="size-3" />
        </Button>
        <Button variant="ghost" size="icon-xs" onClick={onRemove} aria-label={`Remove ${host.alias}`}>
          <Trash2 className="size-3" />
        </Button>
      </div>
    </div>
  );
}
