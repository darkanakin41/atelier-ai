import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Bell, FolderKanban, FolderPlus, LayoutGrid, Plus, Upload } from "lucide-react";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusDot } from "@/components/atoms/StatusDot";
import { FormRow, formRowLabelId } from "@/components/molecules/FormRow";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { PageHeader } from "@/components/molecules/PageHeader";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { RecentCard } from "@/components/molecules/RecentCard";
import { DashboardBand } from "@/components/molecules/DashboardBand";
import { DashboardMetric } from "@/components/molecules/DashboardMetric";
import { DashboardAttentionRow } from "@/components/molecules/DashboardAttentionRow";
import { DashboardWorkspaceRow } from "@/components/molecules/DashboardWorkspaceRow";
import { DashboardProjectRow } from "@/components/molecules/DashboardProjectRow";
import { DashboardActivityRow } from "@/components/molecules/DashboardActivityRow";
import { DashboardMachineRow } from "@/components/molecules/DashboardMachineRow";
import { useProjects } from "@/store/projects";
import { useNotifications } from "@/store/notifications";
import { useWorkspaces, useWorkspaceStatusSignatures, findOrCreateProjectByFolder } from "@/store/workspaces";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";
import type { AgentId } from "@/lib/agents";
import { DashboardFirstRun } from "@/components/organisms/DashboardFirstRun";
import { useRecentHistory } from "@/lib/useRecentHistory";
import { WORKSPACE_FILE_FILTER, parseWorkspaceImportFile, describeWorkspaceImport } from "@/lib/workspaceImportFile";
import { readFileContent } from "@/lib/localFile";
import { onFormEscape } from "@/lib/onFormEscape";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { useRetryToast } from "@/lib/useRetryToast";
import { useConfirm } from "@/lib/useConfirm";
import { formatRelativeTime } from "@/lib/time";
import {
  collectBlockedRows,
  collectRunningWorkspaces,
  collectRecentWorkspaces,
  sortProjectsByActivity,
} from "@/lib/dashboardSections";

// How many idle workspaces the "Pick up where you left off" band surfaces —
// enough to be useful without turning into a second project list.
const RECENT_WORKSPACES_LIMIT = 5;
// Same cap, applied to the "Recently closed" band of deleted/ghost
// workspaces (recreatable from history) — the live-idle case is already
// covered by "Pick up where you left off" above.
const RECENTLY_CLOSED_LIMIT = 5;

// Reading content is capped at 72rem and data rows at 60rem, matching the
// shell's width contract so a 1600px window doesn't stretch row labels and
// their meta to opposite edges.
const READING_WIDTH = "mx-auto w-full max-w-[72rem]";
const DATA_WIDTH = "max-w-[60rem]";

type MachineSummary = {
  name: string;
  host?: string;
  workspaceCount: number;
  runningCount: number;
  blocked: boolean;
};

type Props = {
  onClose: () => void;
  onOpenProject: (projectId: string) => void;
  onOpenFolder: (agentId?: AgentId) => void;
  onOpenRemoteFolder: (host: string, folder: string, agentId: AgentId) => void;
  onAddSshHost: () => void;
  onNewWorkspace: () => void;
  onOpenMachines: () => void;
  onOpenAttentionQueue?: () => void;
  onFocusSidebar?: () => void;
};

export function Dashboard({ onClose, onOpenProject, onOpenFolder, onOpenRemoteFolder, onAddSshHost, onNewWorkspace, onOpenMachines, onOpenAttentionQueue, onFocusSidebar }: Props) {
  const projects = useProjects((s) => s.projects);
  const createProject = useProjects((s) => s.create);
  const allWorkspaces = useWorkspaces((s) => s.workspaces);
  const hosts = useSshHosts((s) => s.hosts);
  // Re-renders only when a session's status or name actually changes, not on
  // every unrelated layouts tick (liveCwd, shellReady, unread, …) — see
  // useWorkspaceStatusSignatures (#493). The bands below still read the live
  // layouts tree fresh via getState() once that happens — every field they
  // read (status, name) must stay folded into the signature or this memo
  // goes stale; see useWorkspaceStatusSignatures's own comment.
  const statusSignatures = useWorkspaceStatusSignatures();
  const createWorkspace = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);
  const jumpToSession = useWorkspaces((s) => s.jumpToSession);
  const recentHistory = useRecentHistory(openWorkspace);
  const notificationEvents = useNotifications((s) => s.events);
  const recentActivity = notificationEvents.slice(0, 5);
  const defaultAgentId = useSettings((s) => s.defaultAgentId);
  const { confirm, confirmDialogJsx } = useConfirm();

  const [creating, setCreating] = useState(false);
  const newProjectInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (creating) newProjectInputRef.current?.focus();
  }, [creating]);
  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState<AgentId>(defaultAgentId);
  const runWithRetryToast = useRetryToast(submit, creating);

  useEscapeToClose(onClose);

  const statsByProject = useMemo(() => {
    const map = new Map<string, { count: number; agents: AgentId[] }>();
    for (const ws of allWorkspaces) {
      const entry = map.get(ws.projectId) ?? { count: 0, agents: [] };
      entry.count += 1;
      if (!entry.agents.includes(ws.agentId)) entry.agents.push(ws.agentId);
      map.set(ws.projectId, entry);
    }
    return map;
  }, [allWorkspaces]);

  const projectNameById = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  // statusSignatures isn't read in the callback body — it's a subscribed
  // dependency purely to re-run the memo when session status changes, since
  // `layouts` is read imperatively via getState() to avoid subscribing to it
  // directly (which would re-render on every layout change, not just status).
  const blockedRows = useMemo(
    () => collectBlockedRows(allWorkspaces, useWorkspaces.getState().layouts, projectNameById),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allWorkspaces, statusSignatures, projectNameById],
  );
  const runningWorkspaces = useMemo(
    () => collectRunningWorkspaces(allWorkspaces, useWorkspaces.getState().layouts),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allWorkspaces, statusSignatures],
  );
  const liveSessionCount = useMemo(
    () => runningWorkspaces.reduce((total, row) => total + row.sessionCount, 0),
    [runningWorkspaces],
  );
  const recentWorkspaces = useMemo(
    () => collectRecentWorkspaces(allWorkspaces, useWorkspaces.getState().layouts, RECENT_WORKSPACES_LIMIT),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allWorkspaces, statusSignatures],
  );
  const sortedProjects = useMemo(
    () => sortProjectsByActivity(projects, allWorkspaces),
    [projects, allWorkspaces],
  );
  // Per-machine rollup for the "Machines" band. Reuses the blocked/running
  // memos above (already keyed on statusSignatures) instead of walking the
  // layouts tree again — local is always "This machine", every registered
  // host gets a row even when it has no workspaces yet.
  const machines = useMemo(() => {
    const local = { workspaceCount: 0, runningCount: 0, blocked: false };
    const byHost = new Map<string, { workspaceCount: number; runningCount: number; blocked: boolean }>();
    for (const workspace of allWorkspaces) {
      if (!workspace.remoteHost) {
        local.workspaceCount += 1;
        continue;
      }
      const entry = byHost.get(workspace.remoteHost) ?? { workspaceCount: 0, runningCount: 0, blocked: false };
      entry.workspaceCount += 1;
      byHost.set(workspace.remoteHost, entry);
    }
    for (const { workspace } of runningWorkspaces) {
      const entry = workspace.remoteHost ? byHost.get(workspace.remoteHost) : local;
      if (entry && entry.workspaceCount > 0) entry.runningCount += 1;
    }
    const blockedWorkspaceIds = new Set<string>();
    for (const row of blockedRows) {
      if (blockedWorkspaceIds.has(row.workspaceId)) continue;
      blockedWorkspaceIds.add(row.workspaceId);
      const entry = row.host ? byHost.get(row.host) : local;
      if (entry && entry.workspaceCount > 0) {
        entry.runningCount += 1;
        entry.blocked = true;
      }
    }
    const summaries: MachineSummary[] = [];
    if (hosts.length > 0 || local.workspaceCount > 0) {
      summaries.push({
        name: "This machine",
        workspaceCount: local.workspaceCount,
        runningCount: local.runningCount,
        blocked: local.blocked,
      });
    }
    for (const host of hosts) {
      const entry = byHost.get(host.alias);
      summaries.push({
        name: host.alias,
        host: host.alias,
        workspaceCount: entry?.workspaceCount ?? 0,
        runningCount: entry?.runningCount ?? 0,
        blocked: entry?.blocked ?? false,
      });
    }
    return summaries;
  }, [allWorkspaces, blockedRows, runningWorkspaces, hosts]);
  // Deleted workspaces only — a live workspace (running, blocked, or merely
  // idle) is already surfaced by one of the bands above; this band exists
  // to close the one gap those don't cover: recreating something you closed.
  const closedHistory = useMemo(
    () => recentHistory.filter((entry) => !entry.exists).slice(0, RECENTLY_CLOSED_LIMIT),
    [recentHistory],
  );

  async function submit() {
    if (!name.trim()) return;
    const id = await runWithRetryToast(
      () => createProject({ name: name.trim(), defaultAgentId: agentId }),
      "Couldn't create project",
    );
    if (id === undefined) return;
    setCreating(false);
    setName("");
    setAgentId(defaultAgentId);
    onOpenProject(id);
  }

  // Top-level import entry point (#351): unlike ImportWorkspaceButton (scoped
  // to whatever project it's rendered inside), this has no project in
  // context, so it resolves/creates one from the file's own folder — the
  // same rule openFolderAsWorkspace uses for "Open a folder".
  async function handleImportWorkspace() {
    try {
      const path = await openFileDialog({ filters: [WORKSPACE_FILE_FILTER] });
      if (!path || typeof path !== "string") return;
      const raw = await readFileContent(path);
      const result = parseWorkspaceImportFile(raw);
      if (!result.ok) {
        toast.error("Couldn't import workspace", { description: result.error });
        return;
      }
      const { name, folder, agentId, remoteHost, env, setup, run } = result.data;
      // Unlike ImportWorkspaceButton (scoped to a project the user has
      // already opened), this creates a new project from the file's own
      // folder/host sight unseen — show exactly what it's about to do first.
      const proceed = await confirm({
        title: `Import "${name}"?`,
        description: describeWorkspaceImport(result.data),
        confirmLabel: "Import",
      });
      if (!proceed) return;
      if (result.droppedInvalidEnvKeys.length > 0) {
        toast.warning("Dropped invalid environment variable name(s) for the remote host", {
          description: result.droppedInvalidEnvKeys.join(", "),
        });
      }
      const projectId = await findOrCreateProjectByFolder(folder, agentId, remoteHost);
      const id = await createWorkspace({ name, folder, agentId, remoteHost, projectId, env, setup, run });
      openWorkspace(id);
    } catch (err) {
      console.error("Couldn't import workspace", err);
      toast.error("Couldn't import workspace");
    }
  }

  function focusProjects() {
    document.getElementById("dashboard-projects")?.scrollIntoView({ block: "start" });
  }

  if (projects.length === 0) {
    return (
      <div className="relative flex h-full w-full flex-col items-center justify-center overflow-y-auto px-6 py-10 md:px-12">
        {confirmDialogJsx}
        <div className="flex w-full max-w-md flex-col">
          <DashboardFirstRun
            onOpenFolder={onOpenFolder}
            onOpenRemoteFolder={onOpenRemoteFolder}
            onImportWorkspace={() => void handleImportWorkspace()}
            onAddSshHost={onAddSshHost}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full flex-col overflow-y-auto">
      {confirmDialogJsx}
      <div className={`${READING_WIDTH} flex flex-col px-6 py-10 md:px-12`}>
      <PageHeader
        className="mb-5"
        eyebrow="Home"
        title="Home"
        meta="Projects, workspaces and agents across every machine."
        actions={!creating ? (
          <>
            <Button onClick={onNewWorkspace} className="gap-1.5">
              <FolderPlus className="size-3.5" />
              New workspace
            </Button>
            <Button variant="outline" onClick={() => void handleImportWorkspace()} className="gap-1.5">
              <Upload className="size-3.5" />
              Import workspace
            </Button>
            <Button variant="outline" onClick={() => setCreating(true)} className="gap-1.5">
              <Plus className="size-3.5" />
              New project
            </Button>
          </>
        ) : undefined}
      />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <DashboardMetric
          label="Running"
          value={runningWorkspaces.length}
          meta={`${liveSessionCount} session${liveSessionCount === 1 ? "" : "s"}`}
          icon={Activity}
          onClick={onFocusSidebar}
        />
        <DashboardMetric
          label="Needs you"
          value={blockedRows.length}
          meta={blockedRows.length === 0 ? "all clear" : "blocked"}
          tone="amber"
          icon={Bell}
          onClick={onOpenAttentionQueue}
        />
        <DashboardMetric
          label="Projects"
          value={sortedProjects.length}
          icon={FolderKanban}
          onClick={focusProjects}
        />
        <DashboardMetric
          label="Workspaces"
          value={allWorkspaces.length}
          icon={LayoutGrid}
          onClick={onFocusSidebar}
        />
      </div>

      <div className="mb-6">
        {creating ? (
          // Not itself interactive — an Escape-to-close listener bubbled up
          // from the real, natively-focusable input inside.
          // eslint-disable-next-line jsx-a11y/no-static-element-interactions
          <div
            className="flex max-w-sm flex-col gap-3 rounded-md border border-border bg-muted/10 p-4"
            onKeyDown={onFormEscape(() => setCreating(false))}
          >
            <FormRow label="NAME" htmlFor="dashboard-new-project-name">
              <Input
                id="dashboard-new-project-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
                placeholder="Project name"
                ref={newProjectInputRef}
              />
            </FormRow>
            <FormRow label="DEFAULT AGENT" htmlFor="dashboard-new-project-agent" groupLabel>
              <AgentPicker
                variant="grid"
                selectedId={agentId}
                onSelect={setAgentId}
                aria-labelledby={formRowLabelId("dashboard-new-project-agent")}
              />
            </FormRow>
            <div className="flex flex-wrap items-start gap-1.5">
              <ButtonWithReason
                disabled={!name.trim()}
                disabledReason="Name the project"
                onClick={() => void submit()}
              >
                Create
              </ButtonWithReason>
              <Button variant="outline" onClick={() => setCreating(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <DashboardBand title="Needs you" className={DATA_WIDTH}>
        {blockedRows.length > 0 ? (
          blockedRows.map((row) => (
            <DashboardAttentionRow
              key={`${row.workspaceId}:${row.sessionId}`}
              sessionName={row.sessionName}
              workspaceName={row.workspaceName}
              projectName={row.projectName}
              host={row.host}
              attention={row.attention}
              waitingMs={row.waitingMs}
              onOpen={() => jumpToSession(row.workspaceId, row.sessionId)}
            />
          ))
        ) : (
          <div className="flex h-8 items-center gap-2 rounded-md px-3 font-mono text-xs text-subtle-foreground">
            <StatusDot tone="muted" label="All clear" />
            All clear — nothing needs you.
          </div>
        )}
      </DashboardBand>

      <div id="dashboard-projects">
        <DashboardBand title="Projects" className={DATA_WIDTH}>
          {sortedProjects.map((p) => {
            const stats = statsByProject.get(p.id);
            return (
              <DashboardProjectRow
                key={p.id}
                name={p.name}
                host={p.host}
                workspaceCount={stats?.count ?? 0}
                agentIds={stats?.agents ?? []}
                onOpen={() => onOpenProject(p.id)}
              />
            );
          })}
        </DashboardBand>
      </div>

      {runningWorkspaces.length > 0 && (
        <DashboardBand title="Running now" className={DATA_WIDTH}>
          {runningWorkspaces.map(({ workspace, sessionCount, status }) => (
            <DashboardWorkspaceRow
              key={workspace.id}
              name={workspace.name}
              projectName={projectNameById.get(workspace.projectId) ?? "Unknown project"}
              status={status}
              meta={`${sessionCount} session${sessionCount === 1 ? "" : "s"}`}
              onOpen={() => openWorkspace(workspace.id)}
            />
          ))}
        </DashboardBand>
      )}

      {recentWorkspaces.length > 0 && (
        <DashboardBand title="Pick up where you left off" className={DATA_WIDTH}>
          {recentWorkspaces.map((workspace) => (
            <DashboardWorkspaceRow
              key={workspace.id}
              name={workspace.name}
              projectName={projectNameById.get(workspace.projectId) ?? "Unknown project"}
              status="idle"
              meta={workspace.lastOpenedAt ? formatRelativeTime(workspace.lastOpenedAt) : "never opened"}
              onOpen={() => openWorkspace(workspace.id)}
            />
          ))}
        </DashboardBand>
      )}

      {closedHistory.length > 0 && (
        <DashboardBand title="Recently closed" className={DATA_WIDTH}>
          <ul className="flex flex-col">
            {closedHistory.map((entry, i) => (
              <RecentCard
                key={entry.snapshot.id}
                snapshot={entry.snapshot}
                exists={entry.exists}
                running={entry.running}
                pinned={entry.pinned}
                index={i}
                onOpen={entry.onOpen}
                onDismiss={entry.onDismiss}
              />
            ))}
          </ul>
        </DashboardBand>
      )}

      <DashboardBand title="Machines" className={DATA_WIDTH}>
        {machines.length === 0 ? (
          <div className="flex h-8 items-center gap-2 rounded-md px-3 font-mono text-xs text-subtle-foreground">
            <StatusDot tone="muted" label="No machines" />
            No machines configured — add one in Settings → Machines.
          </div>
        ) : (
          machines.map((machine) => (
            <DashboardMachineRow
              key={machine.host ?? "local"}
              onOpen={onOpenMachines}
              name={machine.name}
              host={machine.host}
              workspaceCount={machine.workspaceCount}
              runningCount={machine.runningCount}
              blocked={machine.blocked}
            />
          ))
        )}
      </DashboardBand>

      {recentActivity.length > 0 && (
        <DashboardBand title="Recent activity" className={DATA_WIDTH}>
          {recentActivity.map((event) => (
            <DashboardActivityRow
              key={event.id}
              type={event.type}
              message={event.message}
              time={formatRelativeTime(event.timestamp)}
              onOpen={event.paneId ? () => jumpToSession(event.workspaceId, event.paneId!) : undefined}
            />
          ))}
        </DashboardBand>
      )}
      </div>
    </div>
  );
}
