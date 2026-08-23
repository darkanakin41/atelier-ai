import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { AGENTS, type AgentId } from "@/lib/agents";

type Props = {
  name: string;
  host?: string;
  workspaceCount: number;
  agentIds: AgentId[];
  onOpen: () => void;
};

// One row of the Dashboard's compact project list — the host alias renders
// as visible text here rather than behind a tooltip-only icon (see
// RemoteHostIcon, which stays tooltip-based for the sidebar's tighter rows).
export function DashboardProjectRow({ name, host, workspaceCount, agentIds, onOpen }: Props) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 rounded border border-border bg-card/40 px-3 py-2 text-left transition-colors hover:bg-surface-1"
    >
      <MachineIndicator host={host} className="size-3.5 shrink-0 text-subtle-foreground" />
      <span className="truncate font-mono text-sm font-semibold">{name}</span>
      {host && <span className="shrink-0 truncate font-mono text-micro text-subtle-foreground">{host}</span>}
      <span className="ml-auto shrink-0 font-mono text-micro text-subtle-foreground">
        {workspaceCount} workspace{workspaceCount === 1 ? "" : "s"}
      </span>
      {agentIds.length > 0 && (
        <span className="max-w-[35%] shrink-0 truncate font-mono text-micro text-subtle-foreground">
          {agentIds.map((id) => AGENTS[id]?.label ?? id).join(", ")}
        </span>
      )}
    </button>
  );
}
