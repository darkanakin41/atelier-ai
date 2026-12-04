import { Monitor, Server } from "lucide-react";
import { StatusDot, type StatusDotTone } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { ListRow } from "@/components/molecules/ListRow";

type Props = {
  name: string;
  // undefined = the local machine.
  host?: string;
  workspaceCount: number;
  // Live workspaces on this machine, blocked ones included.
  runningCount: number;
  blocked: boolean;
  onOpen?: () => void;
};

// One row of the Dashboard's "Machines" band — answers "where is everything
// running?" at a glance: which machine, how many workspaces, how many live,
// and whether any of them need you (the amber dot wins over the green one).
export function DashboardMachineRow({
  name,
  host,
  workspaceCount,
  runningCount,
  blocked,
  onOpen,
}: Props) {
  const Icon = host ? Server : Monitor;
  const tone: StatusDotTone = blocked ? "amber" : runningCount > 0 ? "pulse" : "muted";
  const toneLabel = blocked ? "Blocked" : runningCount > 0 ? "Running" : "Idle";
  const meta =
    workspaceCount === 0
      ? "No workspaces"
      : runningCount > 0
        ? `${workspaceCount} workspace${workspaceCount === 1 ? "" : "s"} · ${runningCount} running`
        : `${workspaceCount} workspace${workspaceCount === 1 ? "" : "s"}`;

  return (
    <ListRow
      leading={<StatusDot tone={tone} label={toneLabel} />}
      trailing={<span className="shrink-0 font-mono text-xs text-subtle-foreground">{meta}</span>}
      onClick={onOpen}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden="true" className="size-3.5 shrink-0 text-subtle-foreground" />
        <TruncatedText value={name} className="font-mono text-xs font-medium text-foreground" />
      </span>
    </ListRow>
  );
}
