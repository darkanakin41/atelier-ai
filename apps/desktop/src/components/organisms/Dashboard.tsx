import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, FolderOpen, Upload } from "lucide-react";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { FolderDropOverlay } from "@/components/atoms/FolderDropOverlay";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormRow, formRowLabelId } from "@/components/molecules/FormRow";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { RecentCard } from "@/components/molecules/RecentCard";
import { DashboardBand } from "@/components/molecules/DashboardBand";
import { DashboardAttentionRow } from "@/components/molecules/DashboardAttentionRow";
import { DashboardWorkspaceRow } from "@/components/molecules/DashboardWorkspaceRow";
import { DashboardProjectRow } from "@/components/molecules/DashboardProjectRow";
import { useProjects } from "@/store/projects";
import { useWorkspaces, useWorkspaceStatusSignatures, findOrCreateProjectByFolder } from "@/store/workspaces";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";
import { useAgentAvailability, isAgentAvailable } from "@/store/agentAvailability";
import { AGENTS, type AgentId } from "@/lib/agents";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import { useDragOverlay } from "@/lib/useDragOverlay";
import { useRecentHistory } from "@/lib/useRecentHistory";
import { extractDroppedFolderPaths, openFoldersAsWorkspaces, OpenFoldersError } from "@/lib/openFolderWorkspace";
import { WORKSPACE_FILE_FILTER, parseWorkspaceImportFile, describeWorkspaceImport } from "@/lib/workspaceImportFile";
import { readFileContent } from "@/lib/localFile";
import { onFormEscape } from "@/lib/onFormEscape";
import { parseError } from "@/lib/error";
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

type Props = {
  onOpenProject: (projectId: string) => void;
  onOpenFolder: () => void;
  onAddSshHost: () => void;
};

export function Dashboard({ onOpenProject, onOpenFolder, onAddSshHost }: Props) {
  const projects = useProjects((s) => s.projects);
  const createProject = useProjects((s) => s.create);
  const allWorkspaces = useWorkspaces((s) => s.workspaces);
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
  const sshHosts = useSshHosts((s) => s.hosts);
  const defaultAgentId = useSettings((s) => s.defaultAgentId);
  const { confirm, confirmDialogJsx } = useConfirm();
  const agentAvailability = useAgentAvailability((s) => s.availability);
  const agentAvailabilityChecked = useAgentAvailability((s) => s.checked);
  const recheckAgentAvailability = useAgentAvailability((s) => s.recheck);
  // Gates the first-run "no agent installed" hint (#477): only fires once the
  // install check has actually completed, so it can't flash true during the
  // brief window before checkAvailability() (useAppBootstrap) resolves.
  const noAgentInstalled =
    agentAvailabilityChecked &&
    (Object.keys(AGENTS) as AgentId[]).every((id) => !isAgentAvailable(agentAvailability, id));

  const [creating, setCreating] = useState(false);
  const newProjectInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (creating) newProjectInputRef.current?.focus();
  }, [creating]);
  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState<AgentId>(defaultAgentId);

  const folderDrag = useDragOverlay();
  // Tauri's own native drag-drop API (getCurrentWebview().onDragDropEvent)
  // is unavailable here: dragDropEnabled is off in tauri.conf.json so that
  // the file-explorer-to-terminal drag (#223) keeps working on Windows/
  // WebView2, where enabling it disables in-page HTML5 drag-and-drop
  // entirely. Browser drag events (below) still fire, but a dropped File's
  // real filesystem path is never readable from them in plain Chromium/
  // WebView2 (see extractDroppedFolderPaths) — so a folder drop here can
  // only ever tell the user it isn't supported yet, not actually open one.
  // The overlay/hover feedback and drop-target scaffolding are kept for
  // when #411's tradeoff is resolved.
  const isFolderDrag = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const handleDragEnter = (e: React.DragEvent) => {
    if (!isFolderDrag(e)) return;
    e.preventDefault();
    folderDrag.enter();
  };
  const handleDragOver = (e: React.DragEvent) => {
    if (!isFolderDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (!isFolderDrag(e)) return;
    folderDrag.leave();
  };
  const handleDrop = async (e: React.DragEvent) => {
    if (!isFolderDrag(e)) return;
    e.preventDefault();
    folderDrag.reset();
    const folders = extractDroppedFolderPaths(e.dataTransfer);
    if (folders.length === 0) {
      // Always the case today (#411) — extractDroppedFolderPaths can never
      // resolve a real path in plain Chromium/WebView2. Say so rather than
      // silently doing nothing, which just looks broken.
      toast.error("Drag-and-drop isn't supported yet — use “Open a folder” instead");
      return;
    }

    let ids: string[];
    try {
      ids = await openFoldersAsWorkspaces(folders, defaultAgentId, createWorkspace);
    } catch (err) {
      const reason = err instanceof OpenFoldersError ? err.reason : err;
      console.error("Could not open the dropped folder(s)", reason);
      ids = err instanceof OpenFoldersError ? err.createdIds : [];
      toast.error(
        ids.length > 0 ? "Some dropped folders could not be opened" : "Could not open the dropped folder(s)",
      );
    }
    if (!ids[0]) return;
    try {
      openWorkspace(ids[0]);
    } catch (err) {
      console.error("Could not open the created workspace", err);
    }
  };
  const dropHandlers = {
    onDragEnter: handleDragEnter,
    onDragOver: handleDragOver,
    onDragLeave: handleDragLeave,
    onDrop: (e: React.DragEvent) => void handleDrop(e),
  };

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
  const recentWorkspaces = useMemo(
    () => collectRecentWorkspaces(allWorkspaces, useWorkspaces.getState().layouts, RECENT_WORKSPACES_LIMIT),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allWorkspaces, statusSignatures],
  );
  const sortedProjects = useMemo(
    () => sortProjectsByActivity(projects, allWorkspaces),
    [projects, allWorkspaces],
  );
  // Deleted workspaces only — a live workspace (running, blocked, or merely
  // idle) is already surfaced by one of the bands above; this band exists
  // to close the one gap those don't cover: recreating something you closed.
  const closedHistory = useMemo(
    () => recentHistory.filter((entry) => !entry.exists).slice(0, RECENTLY_CLOSED_LIMIT),
    [recentHistory],
  );

  async function submit() {
    if (!name.trim()) return;
    let id: string;
    try {
      id = await createProject({ name: name.trim(), defaultAgentId: agentId });
    } catch (err) {
      console.error("Couldn't create project", err);
      toast.error("Couldn't create project", {
        description: parseError(err),
        action: { label: "Retry", onClick: () => void submit() },
      });
      return;
    }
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

  // An SSH host configured but no project yet means the user is mid-way
  // through the "remote machine" secondary flow — drop them into the full
  // dashboard (where ProjectScreen's folder-add step can offer that host)
  // rather than back into the local-only first-run screen, which has no way
  // to open a workspace on that host.
  const isFirstRun = projects.length === 0 && sshHosts.length === 0;

  if (isFirstRun) {
    return (
      <div
        className="relative flex h-full w-full flex-col items-start justify-center overflow-y-auto px-12 py-10"
        {...dropHandlers}
      >
        {confirmDialogJsx}
        {folderDrag.active && <FolderDropOverlay />}
        <div className="flex max-w-md flex-col gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Atelier</h1>
          <p className="font-mono text-xs text-muted-foreground">
            Pick a folder. Atelier starts Claude Code in it.
          </p>
          {noAgentInstalled && (
            <InlineBanner tone="attention" role="status" className="flex-col items-start rounded-md border">
              <p className="font-mono text-micro text-foreground">
                No agent CLI found on this machine — install{" "}
                <a
                  href="https://docs.claude.com/en/docs/claude-code"
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2"
                >
                  Claude Code
                </a>{" "}
                (or another supported agent) before opening a local folder, or the session won't be able to start.
              </p>
              <button
                type="button"
                onClick={() => void recheckAgentAvailability()}
                className="font-mono text-micro underline underline-offset-2 text-subtle-foreground hover:text-foreground"
              >
                I installed it — recheck
              </button>
            </InlineBanner>
          )}
          <div className="flex gap-1.5">
            <Button onClick={onOpenFolder} className="w-fit gap-1.5">
              <FolderOpen className="size-3.5" />
              Open a folder…
            </Button>
            <Button variant="outline" onClick={() => void handleImportWorkspace()} className="w-fit gap-1.5">
              <Upload className="size-3.5" />
              Import workspace
            </Button>
          </div>
          <p className="font-mono text-micro text-subtle-foreground">
            Working on a remote machine?{" "}
            <button
              type="button"
              onClick={onAddSshHost}
              className="underline underline-offset-2 hover:text-foreground"
            >
              Add an SSH host
            </button>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full flex-col overflow-y-auto px-12 py-10" {...dropHandlers}>
      {confirmDialogJsx}
      {folderDrag.active && <FolderDropOverlay />}
      <h1
        className="mb-1 font-mono text-micro font-medium tracking-[0.25em] uppercase"
        style={{ color: "var(--primary-dim)" }}
      >
        Dashboard
      </h1>
      <h2 className="mb-5 text-xl font-semibold tracking-tight">Your projects</h2>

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
            <div className="flex items-start gap-1.5">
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
        ) : (
          <div className="flex gap-1.5">
            <Button onClick={onOpenFolder} className="gap-1.5">
              <FolderOpen className="size-3.5" />
              Open a folder…
            </Button>
            <Button variant="outline" onClick={() => void handleImportWorkspace()} className="gap-1.5">
              <Upload className="size-3.5" />
              Import workspace
            </Button>
            <Button variant="outline" onClick={() => setCreating(true)} className="gap-1.5">
              <Plus className="size-3.5" />
              New project
            </Button>
          </div>
        )}
      </div>

      {blockedRows.length > 0 && (
        <DashboardBand title="Needs you">
          {blockedRows.map((row) => (
            <DashboardAttentionRow
              key={`${row.workspaceId}:${row.sessionId}`}
              sessionName={row.sessionName}
              workspaceName={row.workspaceName}
              projectName={row.projectName}
              onOpen={() => jumpToSession(row.workspaceId, row.sessionId)}
            />
          ))}
        </DashboardBand>
      )}

      {runningWorkspaces.length > 0 && (
        <DashboardBand title="Running now">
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
        <DashboardBand title="Pick up where you left off">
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
        <DashboardBand title="Recently closed">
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

      <div className="flex flex-col gap-1.5">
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
      </div>
    </div>
  );
}
