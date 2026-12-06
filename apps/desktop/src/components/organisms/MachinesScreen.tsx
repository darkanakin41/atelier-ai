import { useId, useMemo } from "react";
import { Monitor, Plus } from "lucide-react";
import { BackLink } from "@/components/atoms/BackLink";
import { Chip } from "@/components/atoms/Chip";
import { EmptyState } from "@/components/atoms/EmptyState";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { StatusDot, type StatusDotTone } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { PageHeader } from "@/components/molecules/PageHeader";
import { Button } from "@/components/ui/button";
import { hostKeyFor } from "@/lib/claudeProfiles";
import { collectLeaves } from "@/lib/paneTree";
import { aggregateStatus, countByStatus } from "@/lib/sessionStatus";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { useSshHosts } from "@/store/sshHosts";
import { useWorkspaces } from "@/store/workspaces";

type Props = {
  onClose: () => void;
  onOpenWorkspace: (workspaceId: string) => void;
  onAddMachine: () => void;
  // Opens the shared New workspace dialog scoped to this machine.
  onNewWorkspace?: (host?: string) => void;
};

const WORKSPACE_PREVIEW_LIMIT = 4;

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function machineName(host?: string): string {
  return host ? host : "This machine";
}

function machineSubtitle(alias: string | undefined, hostname: string | undefined, user: string | undefined, port: number | undefined): string {
  if (!alias) return "Local";
  if (!hostname) return "SSH host";
  return `${user ? `${user}@` : ""}${hostname}${port ? `:${port}` : ""}`;
}

export function MachinesScreen({ onClose, onOpenWorkspace, onAddMachine, onNewWorkspace }: Props) {
  const idBase = useId();
  const hosts = useSshHosts((s) => s.hosts);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useWorkspaces((s) => s.layouts);
  const profiles = useClaudeAccounts((s) => s.profiles);

  const localWorkspaces = useMemo(() => workspaces.filter((w) => !w.remoteHost), [workspaces]);

  const machines = useMemo(() => {
    const groups = [
      ...(localWorkspaces.length > 0 || hosts.length > 0
        ? [{ alias: undefined, name: "This machine", subtitle: "Local", workspaces: localWorkspaces }]
        : []),
      ...hosts.map((h) => ({
        alias: h.alias,
        name: machineName(h.alias),
        subtitle: machineSubtitle(h.alias, h.hostname, h.user, h.port),
        workspaces: workspaces.filter((w) => w.remoteHost === h.alias),
      })),
    ];

    return groups.map((group) => {
      const leaves = group.workspaces.flatMap((w) => collectLeaves(layouts[w.id]?.root ?? null));
      const sessions = leaves.map((l) => l.session);
      const blocked = countByStatus(sessions, "blocked");
      const running = countByStatus(sessions, "working");
      const live = sessions.some((s) => s.status !== "exited");
      const tone: StatusDotTone = blocked > 0 ? "amber" : live ? "pulse" : "muted";
      return {
        ...group,
        accounts: (profiles ?? {})[hostKeyFor(group.alias)] ?? [],
        blocked,
        running,
        tone,
      };
    });
  }, [hosts, layouts, localWorkspaces, profiles, workspaces]);

  const agentCount = useMemo(
    () =>
      workspaces.reduce(
        (total, w) =>
          total + collectLeaves(layouts[w.id]?.root ?? null).filter((l) => l.session.kind === "agent").length,
        0,
      ),
    [layouts, workspaces],
  );

  const toneLabel: Record<StatusDotTone, string> = {
    amber: "Needs input",
    pulse: "Running",
    muted: "Idle",
    primary: "Active",
  };

  const isEmpty = machines.length === 0;
  const machineCount = isEmpty ? 0 : machines.length;

  return (
    <div data-testid="machines-screen" className="flex h-full w-full flex-col overflow-y-auto px-6 py-10 md:px-12">
      <BackLink onClick={onClose} />
      <PageHeader
        eyebrow="Infrastructure"
        title="Machines"
        meta={`${plural(machineCount, "machine")} · ${plural(workspaces.length, "workspace")} · ${plural(agentCount, "agent")}`}
        actions={
          <Button variant="outline" size="sm" onClick={onAddMachine} className="gap-1.5">
            <Plus className="size-3.5" />
            Add machine
          </Button>
        }
      />

      {isEmpty ? (
        <EmptyState
          icon={Monitor}
          title="No machines configured — add one in Settings → Machines."
          description="Atelier can run workspaces on this machine and on any SSH host you add."
          action={{ label: "Add machine", onClick: onAddMachine }}
          className="mt-10"
        />
      ) : (
        <div className="mt-6 grid w-full max-w-[72rem] items-stretch gap-3 md:grid-cols-2">
          {machines.map((machine) => {
            const titleId = `${idBase}-machine-${machine.alias ?? "local"}`;
            return (
              <article
                key={machine.alias ?? "local"}
                aria-labelledby={titleId}
                className="flex h-full flex-col rounded-lg border border-border bg-card"
              >
                <div className="flex items-start gap-2.5 border-b border-border/60 px-3.5 py-3">
                  <MachineIndicator host={machine.alias} className="mt-0.5 size-4 shrink-0 text-muted-foreground" decorative />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h2 id={titleId} className="truncate text-sm font-semibold">
                        {machine.name}
                      </h2>
                      <StatusDot tone={machine.tone} label={toneLabel[machine.tone]} />
                    </div>
                    <TruncatedText value={machine.subtitle} className="block font-mono text-xs text-subtle-foreground" />
                  </div>
                </div>

                <dl className="grid grid-cols-4 gap-2 border-b border-border/60 px-3.5 py-2.5">
                  {[
                    { label: "Workspaces", value: machine.workspaces.length },
                    { label: "Running", value: machine.running },
                    { label: "Blocked", value: machine.blocked },
                    { label: "Accounts", value: machine.accounts.length },
                  ].map(({ label, value }) => (
                    <div key={label}>
                      <dt className="text-[10px] font-medium uppercase tracking-wider text-subtle-foreground">{label}</dt>
                      <dd className="font-mono text-sm text-foreground">{value}</dd>
                    </div>
                  ))}
                </dl>

                <div className="flex flex-col gap-2 px-3.5 py-3">
                  <div className="flex flex-wrap items-center gap-1">
                    {machine.accounts.length > 0 ? (
                      machine.accounts.map((account) => (
                        <Chip key={account.id} tone="neutral" variant="outline">
                          {account.label}
                        </Chip>
                      ))
                    ) : (
                      <span className="text-xs text-subtle-foreground">No Claude accounts</span>
                    )}
                  </div>

                  {machine.workspaces.length > 0 ? (
                    <ul className="flex flex-col gap-0.5">
                      {machine.workspaces.slice(0, WORKSPACE_PREVIEW_LIMIT).map((workspace) => {
                        const leaves = collectLeaves(layouts[workspace.id]?.root ?? null);
                        const status = aggregateStatus(leaves.map((l) => l.session));
                        return (
                          <li key={workspace.id}>
                            <button
                              type="button"
                              onClick={() => onOpenWorkspace(workspace.id)}
                              className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs transition-colors hover:bg-surface-1 hover:text-foreground"
                            >
                              <StatusDot status={status} />
                              <TruncatedText value={workspace.name} className="min-w-0 flex-1 text-muted-foreground" />
                              <span className="shrink-0 font-mono text-[10px] text-subtle-foreground">
                                {plural(leaves.length, "session")}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="text-xs text-subtle-foreground">No workspaces on this machine yet.</p>
                  )}

                  {machine.workspaces.length > WORKSPACE_PREVIEW_LIMIT && (
                    <p className="font-mono text-[10px] text-subtle-foreground">
                      +{machine.workspaces.length - WORKSPACE_PREVIEW_LIMIT} more
                    </p>
                  )}
                </div>

                <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 px-3.5 py-2">
                  <span className="text-[11px] text-subtle-foreground">Live session status</span>
                  <Button variant="outline" size="sm" className="gap-1.5" onClick={() => onNewWorkspace?.(machine.alias)}>
                    <Plus className="size-3.5" aria-hidden="true" />
                    New workspace here
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
