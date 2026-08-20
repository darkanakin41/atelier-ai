import { Monitor } from "lucide-react";
import { RemoteHostIcon } from "@/components/atoms/RemoteHostIcon";

type Props = {
  // undefined = local machine.
  host?: string;
  className?: string;
};

// Shared "which machine" glyph — a remote host icon when `host` is set, a
// local-machine icon otherwise. Centralizes the host/local branch so it
// can't drift between call sites (project cards, group headers, etc.).
export function MachineIndicator({ host, className }: Props) {
  if (host) return <RemoteHostIcon host={host} className={className} />;
  return <Monitor className={className ?? "size-3 shrink-0 text-muted-foreground/30"} aria-label="This machine" />;
}
