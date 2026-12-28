import { useEffect, useMemo, useRef, useState } from "react";
import { FolderPlus, Plus, Upload } from "lucide-react";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormRow, formRowLabelId } from "@/components/molecules/FormRow";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { PageFrame } from "@/components/molecules/PageFrame";
import { PageHeader } from "@/components/molecules/PageHeader";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { LiveSessions } from "@/components/organisms/LiveSessions";
import { FinishedSessions } from "@/components/organisms/FinishedSessions";
import { SharedFileWarnings } from "@/components/organisms/SharedFileWarnings";
import { ResumeList } from "@/components/organisms/ResumeList";
import { useProjects } from "@/store/projects";
import { useWorkspaces, findOrCreateProjectByFolder } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useClaudeAccounts, type ProfilesByHost } from "@/store/claudeAccounts";
import { useSessionStats } from "@/store/sessionStats";
import type { AgentId } from "@/lib/agents";
import { DashboardFirstRun } from "@/components/organisms/DashboardFirstRun";
import { useRecentHistory } from "@/lib/useRecentHistory";
import { WORKSPACE_FILE_FILTER, parseWorkspaceImportFile, describeWorkspaceImport } from "@/lib/workspaceImportFile";
import { readFileContent } from "@/lib/localFile";
import { onFormEscape } from "@/lib/onFormEscape";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { useRetryToast } from "@/lib/useRetryToast";
import { useConfirm } from "@/lib/useConfirm";
import { useNow } from "@/lib/useNow";
import { useElementWidth } from "@/lib/useElementWidth";
import { useLiveLayouts } from "@/lib/useLiveLayouts";
import { useLiveStatsRefresh } from "@/lib/useLiveStatsRefresh";
import { useFiveHourWindows } from "@/lib/useFiveHourWindows";
import { useMachineReachability } from "@/lib/useMachineReachability";
import { sendToSession } from "@/lib/sendToSession";
import { isInTurn } from "@/lib/sessionStatus";
import { closePane } from "@/lib/closePane";
import { jumpAndFocusSession } from "@/lib/jumpAndFocusSession";
import { findLeaf } from "@/lib/paneTree";
import {
  accountTargetsOf,
  collectLiveSessionTargets,
  describeLiveSession,
  liveStatusLine,
  sortLiveSessions,
  statsTargetsOf,
  type LiveSession,
} from "@/lib/liveSessions";
import { collectFinishedSessions, foldersToRead, isToReview, type FinishedSession } from "@/lib/finishedSessions";
import { useFolderChanges } from "@/lib/useFolderChanges";
import { plural } from "@/lib/machineList";
import { buildResumeItems, type ResumeFilter, type ResumeItem } from "@/lib/resumeItems";

// Widths of Home's own content box, not of the window: the sidebar takes a
// variable share. Below COMPACT the Live table drops to five columns; from
// WIDE, Resume moves into a right-hand column.
const COMPACT_BELOW_PX = 900;
const WIDE_FROM_PX = 1500;
const NO_PROFILES: ProfilesByHost = {};
const ESCAPE = "\x1b";

type Props = {
  onClose: () => void;
  onOpenProject: (projectId: string) => void;
  onOpenFolder: (agentId?: AgentId) => void;
  onOpenRemoteFolder: (host: string, folder: string, agentId: AgentId) => void;
  onAddSshHost: () => void;
  onNewWorkspace: () => void;
  onOpenMachines: () => void;
  onOpenAttentionQueue?: () => void;
  onAnswerSession?: (workspaceId: string, sessionId: string) => void;
  onOpenFinished?: (session: FinishedSession) => void;
  onReviewFinished?: (session: FinishedSession, root?: string) => void;
  onSetUpCheck?: (projectId: string) => void;
  onFocusSidebar?: () => void;
  onCompare: (leftWorkspaceId: string, rightWorkspaceId: string, base: string) => void;
};

export function Dashboard({ onClose, onOpenProject, onOpenFolder, onOpenRemoteFolder, onAddSshHost, onNewWorkspace, onOpenMachines, onOpenAttentionQueue, onAnswerSession, onOpenFinished, onReviewFinished, onSetUpCheck, onFocusSidebar, onCompare }: Props) {
  const projects = useProjects((s) => s.projects);
  const createProject = useProjects((s) => s.create);
  const allWorkspaces = useWorkspaces((s) => s.workspaces);
  const history = useWorkspaces((s) => s.history);
  const layouts = useLiveLayouts();
  const restorable = useWorkspaces((s) => s.restorable);
  const clearFinished = useWorkspaces((s) => s.clearFinished);
  const activeRoots = useSettings((s) => s.layout.panelActiveRootByWorkspace);
  const createWorkspace = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);
  const recentHistory = useRecentHistory(openWorkspace);
  const defaultAgentId = useSettings((s) => s.defaultAgentId);
  const profilesByHost = useClaudeAccounts((s) => s.profiles) ?? NO_PROFILES;
  const statsById = useSessionStats((s) => s.byId);
  const { confirm, confirmDialogJsx } = useConfirm();
  const [rootRef, rootWidth] = useElementWidth<HTMLDivElement>();
  const compact = rootWidth !== null && rootWidth < COMPACT_BELOW_PX;
  const wide = rootWidth !== null && rootWidth >= WIDE_FROM_PX;

  const [creating, setCreating] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const newProjectInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (creating) newProjectInputRef.current?.focus();
  }, [creating]);
  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState<AgentId>(defaultAgentId);
  const [resumeFilter, setResumeFilter] = useState<ResumeFilter>("all");
  const runWithRetryToast = useRetryToast(submit, creating);

  useEscapeToClose(onClose);

  const projectNameById = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const liveTargets = useMemo(
    () => collectLiveSessionTargets(allWorkspaces, layouts).filter((target) => !isToReview(target.session)),
    [allWorkspaces, layouts],
  );
  const finishedSessions = useMemo(
    () => collectFinishedSessions({ workspaces: allWorkspaces, layouts, restorable, projectNameById, activeRoots }),
    [allWorkspaces, layouts, restorable, projectNameById, activeRoots],
  );
  const { byFolder, read: readFolderChanges } = useFolderChanges(foldersToRead(finishedSessions));
  const statsTargets = useMemo(() => statsTargetsOf(liveTargets, profilesByHost), [liveTargets, profilesByHost]);
  useLiveStatsRefresh(statsTargets);
  const accountTargets = useMemo(() => accountTargetsOf(liveTargets, profilesByHost), [liveTargets, profilesByHost]);
  const windowPctByAccount = useFiveHourWindows(accountTargets);
  const ticking = liveTargets.some((t) => isInTurn(t.session.status));
  const now = useNow(ticking ? 1_000 : 30_000);
  const liveSessions = useMemo(
    () =>
      sortLiveSessions(
        liveTargets.map((target) =>
          describeLiveSession(target, { projectNameById, profilesByHost, statsById, windowPctByAccount, now }),
        ),
      ),
    [liveTargets, projectNameById, profilesByHost, statsById, windowPctByAccount, now],
  );

  const remoteHosts = useMemo(
    () => [...new Set(allWorkspaces.flatMap((ws) => (ws.remoteHost ? [ws.remoteHost] : [])))].sort(),
    [allWorkspaces],
  );
  const reachability = useMachineReachability(remoteHosts);

  const resumeItems = useMemo(
    () => buildResumeItems({ workspaces: allWorkspaces, layouts, projects, history }),
    [allWorkspaces, layouts, projects, history],
  );
  const historyById = useMemo(
    () => new Map(recentHistory.map((entry) => [entry.snapshot.id, entry])),
    [recentHistory],
  );

  function sessionOf(row: LiveSession) {
    return findLeaf(useWorkspaces.getState().layouts[row.workspaceId]?.root ?? null, row.sessionId)?.session;
  }

  function answer(row: LiveSession) {
    if (onAnswerSession) onAnswerSession(row.workspaceId, row.sessionId);
    else onOpenAttentionQueue?.();
  }

  function interrupt(row: LiveSession) {
    const session = sessionOf(row);
    if (!session) return;
    sendToSession(session, ESCAPE).catch(() =>
      toast.error(`Couldn't interrupt ${row.sessionName}`, { description: "Open the workspace and press Esc there." }),
    );
  }

  function openResumeItem(item: ResumeItem) {
    if (item.kind === "project") onOpenProject(item.id);
    else if (item.kind === "workspace") openWorkspace(item.id);
    else historyById.get(item.id)?.onOpen();
  }

  function showProjects() {
    setResumeFilter("project");
    document.getElementById("dashboard-resume")?.scrollIntoView({ block: "start" });
  }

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

  const live = (
    <LiveSessions
      sessions={liveSessions}
      compact={compact}
      unreachable={reachability.unreachable}
      probing={reachability.probing}
      onRetryMachine={reachability.retry}
      onOpenMachines={onOpenMachines}
      onOpenAttentionQueue={onOpenAttentionQueue}
      onOpenSession={(row) => jumpAndFocusSession(row.workspaceId, row.sessionId)}
      onAnswer={answer}
      onInterrupt={interrupt}
      onKill={(row) => closePane(row.workspaceId, row.sessionId)}
    />
  );
  const finished = (
    <FinishedSessions
      sessions={finishedSessions}
      byFolder={byFolder}
      compact={compact}
      onReview={(session, root) => onReviewFinished?.(session, root)}
      onOpen={(session) => onOpenFinished?.(session)}
      onRetry={(session) => foldersToRead([session]).forEach(readFolderChanges)}
      onDismiss={clearFinished}
      onSetUpCheck={(projectId) => onSetUpCheck?.(projectId)}
      onEmptied={() => titleRef.current?.focus()}
    />
  );
  const resume = (
    <div id="dashboard-resume" className="min-w-0 scroll-mt-6">
      <ResumeList
        items={resumeItems}
        filter={resumeFilter}
        onFilterChange={setResumeFilter}
        layout={wide ? "rail" : compact ? "compact" : "table"}
        onOpen={openResumeItem}
        onDismiss={(item) => historyById.get(item.id)?.onDismiss()}
      />
    </div>
  );

  return (
    <PageFrame ref={rootRef}>
      {confirmDialogJsx}
      <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-6">
      <PageHeader
        className={compact ? "flex-col" : undefined}
        eyebrow="Home"
        title={liveStatusLine(liveSessions, finishedSessions.length)}
        titleRef={titleRef}
        titleTabIndex={-1}
        meta={
          <>
            <Button size="xs" variant="ghost" className="-ml-2" onClick={showProjects}>
              {plural(projects.length, "project")}
            </Button>
            <Button size="xs" variant="ghost" onClick={onFocusSidebar}>
              {plural(allWorkspaces.length, "workspace")}
            </Button>
          </>
        }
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

      {creating && (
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
      )}
      </div>

      <SharedFileWarnings
        workspaces={allWorkspaces}
        layouts={layouts}
        projectNameById={projectNameById}
        onCompare={onCompare}
        onLastDismissed={() => titleRef.current?.focus()}
      />
      {wide ? (
        <div className="grid grid-cols-[minmax(0,1fr)_27.5rem] items-start gap-6">
          <div className="flex min-w-0 flex-col gap-8">
            {live}
            {finished}
          </div>
          {resume}
        </div>
      ) : (
        <>
          {live}
          {finished}
          {resume}
        </>
      )}
      </div>
    </PageFrame>
  );
}
