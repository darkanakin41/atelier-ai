import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/molecules/SectionCard";
import { SshHostForm } from "@/components/organisms/SshHostForm";
import type { RegisteredSshHost } from "@/store/sshHosts";

type Props = {
  // undefined = this machine, which has no SSH connection.
  host?: RegisteredSshHost;
  onRemove: () => void;
};

export function MachineConnectionTab({ host, onRemove }: Props) {
  if (!host) {
    return (
      <SectionCard title="SSH connection">
        <p className="px-4 py-3 text-sm text-muted-foreground">
          This machine runs agents directly. There is no SSH connection to set up.
        </p>
      </SectionCard>
    );
  }

  return (
    <SectionCard title="SSH connection">
      <div className="p-4">
        <SshHostForm
          key={host.alias}
          host={host}
          secondaryActions={
            <Button variant="ghost" className="gap-1.5 text-destructive hover:text-destructive" onClick={onRemove}>
              <Trash2 className="size-3.5" aria-hidden="true" />
              Remove machine
            </Button>
          }
        />
      </div>
    </SectionCard>
  );
}
