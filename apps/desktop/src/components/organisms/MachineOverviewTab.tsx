import type { ReactNode } from "react";
import { AlertTriangle, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/atoms/Chip";
import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { SectionCard } from "@/components/molecules/SectionCard";
import { StatStrip, type StatStripItem } from "@/components/molecules/StatStrip";
import { collectLeaves } from "@/lib/paneTree";
import { aggregateStatus } from "@/lib/sessionStatus";
import { connectionDisplay, plural, reachabilityDetail, type MachineConnection, type MachineEntry } from "@/lib/machineList";
import { installedAgentsSummary, machineAgentRows, type MachineAgents } from "@/lib/machineAgents";
import type { PaneNode } from "@/lib/workspaceTypes";

type OverviewWorkspace = { id: string; name: string; folder: string; remoteHost?: string };

type Props = {
  entry: MachineEntry<OverviewWorkspace>;
  connection: MachineConnection;
  agents: { status: "loading" | "ready" | "error"; report?: MachineAgents };
  layouts: Record<string, { root: PaneNode | null } | undefined>;
  onEditConnection: () => void;
  onOpenWorkspace: (workspaceId: string) => void;
  onNewWorkspace: () => void;
  // How the machine differs from its profile, or the sync in progress.
  profileSection?: ReactNode;
};

export function MachineOverviewTab({
  entry,
  connection,
  agents,
  layouts,
  onEditConnection,
  onOpenWorkspace,
  onNewWorkspace,
  profileSection,
}: Props) {
  const reachable = connectionDisplay(connection);
  const unknown = agents.status === "loading" ? "Checking…" : "Unknown";
  const agentSummary = agents.report ? installedAgentsSummary(machineAgentRows(agents.report)) : { value: unknown };

  const stats: StatStripItem[] = [
    {
      label: "Reachable",
      value: (
        <>
          <StatusDot tone={reachable.tone} />
          {connection.state === "unreachable" ? "No" : reachable.label}
        </>
      ),
      detail: reachabilityDetail(connection),
    },
    {
      label: "System",
      value: <TruncatedText value={agents.report?.os ?? unknown} />,
      detail: agents.report?.arch ?? undefined,
    },
    {
      label: "Agents",
      value: agentSummary.value,
      detail: agentSummary.detail,
    },
    {
      label: "Sessions",
      value: entry.running > 0 ? `${entry.running} running` : "None running",
      detail: plural(entry.workspaces.length, "workspace"),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {connection.state === "unreachable" && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-destructive/50 bg-card px-4 py-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            Can't reach {entry.name}. <span className="font-mono text-xs">{connection.reason}</span>. Check that the
            machine is on, or edit the connection.
          </p>
          <Button size="sm" variant="outline" onClick={onEditConnection}>
            Edit connection
          </Button>
        </div>
      )}

      <StatStrip items={stats} stale={connection.state === "unreachable"} />

      {connection.state === "unreachable" && (
        <p className="text-xs text-subtle-foreground">
          Agents and system stay unknown while the machine is unreachable. Retry the connection once it is back.
        </p>
      )}

      {profileSection}

      <SectionCard
        title={`Workspaces on ${entry.name}`}
        actions={
          <Button size="sm" variant="outline" className="gap-1.5" onClick={onNewWorkspace}>
            <Plus className="size-3.5" aria-hidden="true" />
            New workspace here
          </Button>
        }
      >
        {entry.workspaces.length === 0 ? (
          <p className="px-4 py-3 text-xs text-subtle-foreground">No workspaces on this machine yet.</p>
        ) : (
          <ul>
            {entry.workspaces.map((workspace) => {
              const sessions = collectLeaves(layouts[workspace.id]?.root ?? null).map((l) => l.session);
              const status = aggregateStatus(sessions);
              return (
                <li key={workspace.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    onClick={() => onOpenWorkspace(workspace.id)}
                    className="flex w-full items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <StatusDot status={status} />
                    <TruncatedText value={workspace.name} className="shrink-0 text-sm font-medium" />
                    <TruncatedText value={workspace.folder} className="min-w-0 flex-1 font-mono text-xs text-subtle-foreground" />
                    {status === "blocked" ? (
                      <Chip tone="warning" variant="filled" className="rounded-sm px-1.5 font-mono">
                        needs you
                      </Chip>
                    ) : sessions.length > 0 ? (
                      <Chip tone="muted" variant="outline" className="rounded-sm font-mono">
                        {plural(sessions.length, "session")}
                      </Chip>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}
