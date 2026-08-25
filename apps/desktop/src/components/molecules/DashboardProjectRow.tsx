import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { TruncatedText } from "@/components/atoms/TruncatedText";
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
  const agentLabels = agentIds.map((id) => AGENTS[id]?.label ?? id).join(", ");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 rounded-md border border-border bg-card/40 px-3 py-2 text-left transition-colors hover:bg-surface-1"
    >
      <MachineIndicator host={host} className="size-3.5 shrink-0 text-subtle-foreground" />
      <TruncatedText value={name} className="font-mono text-sm font-semibold" />
      {host && <TruncatedText value={host} className="shrink-0 font-mono text-micro text-subtle-foreground" />}
      <span className="ml-auto shrink-0 font-mono text-micro text-subtle-foreground">
        {workspaceCount} workspace{workspaceCount === 1 ? "" : "s"}
      </span>
      {agentIds.length > 0 && (
        <TruncatedText
          value={agentLabels}
          className="max-w-[35%] shrink-0 font-mono text-micro text-subtle-foreground"
        />
      )}
    </button>
  );
}
