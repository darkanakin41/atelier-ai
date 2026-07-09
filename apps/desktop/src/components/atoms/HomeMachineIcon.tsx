import { Laptop } from "lucide-react";

type Props = {
  machineName: string;
  online: boolean;
  className?: string;
};

export function HomeMachineIcon({ machineName, online, className }: Props) {
  return (
    <span title={`Homed on ${machineName} (${online ? "online" : "offline"})`}>
      <Laptop className={className ?? "size-3 shrink-0 text-muted-foreground/30"} />
    </span>
  );
}
