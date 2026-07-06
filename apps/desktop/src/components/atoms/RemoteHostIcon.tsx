import { Server } from "lucide-react";

type Props = {
  host: string;
  className?: string;
};

export function RemoteHostIcon({ host, className }: Props) {
  return (
    <span title={host}>
      <Server className={className ?? "size-3 shrink-0 text-muted-foreground/30"} />
    </span>
  );
}
