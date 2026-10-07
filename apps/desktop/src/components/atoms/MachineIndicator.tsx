import { Monitor } from "lucide-react";
import { RemoteHostIcon } from "@/components/atoms/RemoteHostIcon";

type Props = {
  // undefined = local machine.
  host?: string;
  className?: string;
  // The caller already names the machine as text, so the icon stays silent.
  decorative?: boolean;
};

// Shared "which machine" glyph — a remote host icon when `host` is set, a
// local-machine icon otherwise. Centralizes the host/local branch so it
// can't drift between call sites (project cards, group headers, etc.).
export function MachineIndicator({ host, className, decorative }: Props) {
  if (host) return <RemoteHostIcon host={host} className={className} decorative={decorative} />;
  return (
    <Monitor
      className={className ?? "size-3 shrink-0 text-subtle-foreground"}
      {...(decorative ? {} : { role: "img", "aria-label": "This machine" })}
    />
  );
}
