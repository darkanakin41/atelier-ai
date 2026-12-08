import { StatusDot } from "@/components/atoms/StatusDot";
import { Button } from "@/components/ui/button";

type Props = {
  machine: string;
  reason: string;
  checking: boolean;
  onRetry: () => void;
  onOpenMachines: () => void;
};

export function MachineUnreachableNotice({ machine, reason, checking, onRetry, onOpenMachines }: Props) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-foreground">
      <StatusDot status="exited" size="md" label="Unreachable" />
      <span>
        <strong className="font-medium">{machine} is unreachable</strong>{" "}
        <span className="text-muted-foreground">({reason}). Its sessions may be out of date.</span>
      </span>
      <Button size="xs" variant="ghost" onClick={onRetry} disabled={checking}>
        {checking ? "Still checking…" : "Retry"}
      </Button>
      <Button size="xs" variant="ghost" onClick={onOpenMachines}>
        Open Machines
      </Button>
    </div>
  );
}
