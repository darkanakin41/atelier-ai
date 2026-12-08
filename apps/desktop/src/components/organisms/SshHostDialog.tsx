import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SshHostForm } from "@/components/organisms/SshHostForm";
import type { RegisteredSshHost } from "@/store/sshHosts";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  host?: RegisteredSshHost;
  secondaryActions?: ReactNode;
};

export function SshHostDialog({ open, onOpenChange, host, secondaryActions }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            {host ? "Edit machine" : "Add machine"}
          </DialogTitle>
        </DialogHeader>
        <SshHostForm
          key={host?.alias ?? "new"}
          host={host}
          focusAliasOnMount
          onSaved={() => onOpenChange(false)}
          secondaryActions={secondaryActions}
        />
      </DialogContent>
    </Dialog>
  );
}
