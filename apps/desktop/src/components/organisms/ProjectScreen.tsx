import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { X, Plus, Trash2, MoreHorizontal, Pencil, Play } from "lucide-react";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { StatusDot } from "@/components/atoms/StatusDot";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IconButton } from "@/components/atoms/IconButton";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { PageFrame } from "@/components/molecules/PageFrame";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormRow, formRowLabelId } from "@/components/molecules/FormRow";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { RecentCard } from "@/components/molecules/RecentCard";
import { AddFolderButton } from "@/components/molecules/AddFolderButton";
import { UnknownCountChip } from "@/components/atoms/UnknownCountChip";
import { GitRepoBadge } from "@/components/molecules/GitRepoBadge";
import { EnvVarEditor } from "@/components/molecules/EnvVarEditor";
import { LaunchControls } from "@/components/molecules/LaunchControls";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { CollapsibleSection } from "@/components/molecules/CollapsibleSection";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { blockedSessionLabel } from "@/lib/blockedSessionLabel";
import { CONSOLE_ROW_DIVIDER } from "@/lib/consoleStyles";
import { cn } from "@/lib/utils";
import { WorkspaceSettingsButton } from "@/components/molecules/WorkspaceSettingsButton";
import { RemoteFolderForm } from "@/components/molecules/RemoteFolderForm";
import { ImportWorkspaceButton } from "@/components/atoms/ImportWorkspaceButton";
import { ProjectCheckSettings } from "@/components/organisms/ProjectCheckSettings";
import { SshHostDialog } from "@/components/organisms/SshHostDialog";
import { useProjects } from "@/store/projects";
import { useSnippets } from "@/store/snippets";
import { useWorkspaces } from "@/store/workspaces";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";
import { basename } from "@/lib/basename";
import { createWorktreeWorkspace } from "@/lib/openFolderWorkspace";
import { useConfirm } from "@/lib/useConfirm";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { onFormEscape } from "@/lib/onFormEscape";
import { useRecentHistory } from "@/lib/useRecentHistory";
import { runWithToast } from "@/lib/runWithToast";
import { useRetryToast } from "@/lib/useRetryToast";
import { parseError } from "@/lib/error";
import { useAsyncList } from "@/lib/useAsyncList";
import { readGitRepoInfo, type GitRepoInfo, type GitWorktreeInfo } from "@/lib/gitRepoInfo";
import { rowsFromEnv, envFromRows, type EnvRow } from "@/lib/envRows";
import { collectLeaves } from "@/lib/paneTree";
import { aggregateStatus, countByStatus } from "@/lib/sessionStatus";
import { agentLabel, type AgentId, type LaunchOptions } from "@/lib/agents";

type Tab = "overview" | "workspaces" | "settings";

const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "workspaces", label: "Workspaces" },
  { id: "settings", label: "Defaults" },
];

type Props = {
  projectId: string;
  initialTab?: Tab;
  onClose: () => void;
  onOpenWorkspace: (id: string) => void;
  onLaunchWorkspace: (id: string) => void;
};

export function ProjectScreen({ projectId, initialTab = "overview", onClose, onOpenWorkspace, onLaunchWorkspace }: Props) {
  const project = useProjects((s) => s.projects.find((p) => p.id === projectId));
  const renameProject = useProjects((s) => s.rename);
  const updateProject = useProjects((s) => s.update);
  const addFolder = useProjects((s) => s.addFolder);
  const removeFolder = useProjects((s) => s.removeFolder);
  const removeProject = useProjects((s) => s.remove);
  const { confirm, confirmDialogJsx } = useConfirm();

  const sshHosts = useSshHosts((s) => s.hosts);
  const globalLaunchDefaults = useSettings((s) => s.defaultLaunchOptions);

  const allWorkspaces = useWorkspaces((s) => s.workspaces);
  const workspaces = useMemo(
    () => allWorkspaces.filter((w) => w.projectId === projectId),
    [allWorkspaces, projectId],
  );
  const layouts = useWorkspaces((s) => s.layouts);
  const createWorkspace = useWorkspaces((s) => s.create);
  const recentHistory = useRecentHistory(onOpenWorkspace, projectId);

  const [tab, setTab] = useState<Tab>(initialTab);
  const [nameDraft, setNameDraft] = useState(project?.name ?? "");
  const [editingName, setEditingName] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editingName) nameInputRef.current?.focus();
  }, [editingName]);
  const [addingFolder, setAddingFolder] = useState(false);
  const [pendingHost, setPendingHost] = useState<string | undefined>(undefined);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const newWorkspaceNameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (creatingWorkspace) newWorkspaceNameRef.current?.focus();
  }, [creatingWorkspace]);
  const [newFolder, setNewFolder] = useState("");
  const [newName, setNewName] = useState("");
  const [newNameTouched, setNewNameTouched] = useState(false);
  const [newAgentId, setNewAgentId] = useState<AgentId>(project?.defaultAgentId ?? "claude");
  const [envRows, setEnvRows] = useState<EnvRow[]>(() => rowsFromEnv(project?.env));
  const [launchDefaults, setLaunchDefaults] = useState<LaunchOptions>(() => project?.launchDefaults ?? {});
  const [editingRemoteHost, setEditingRemoteHost] = useState(false);
  const runWithRetryToast = useRetryToast(launchNewWorkspace, creatingWorkspace);

  useEffect(() => {
    setEnvRows(rowsFromEnv(project?.env));
    setLaunchDefaults(project?.launchDefaults ?? {});
    // Only reset the drafts when switching to a different project — not on
    // every store update, or a user's in-progress edit would be clobbered by
    // the round-trip through updateProject below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // Re-seeds on every open rather than just at mount, so a project default
  // agent changed after this screen first mounted is reflected (#340).
  useEffect(() => {
    if (creatingWorkspace) setNewAgentId(project?.defaultAgentId ?? "claude");
  }, [creatingWorkspace, project?.defaultAgentId]);

  useEscapeToClose(onClose);

  // git2 reads the local filesystem directly, so probing only makes sense for
  // a local project's folders. A remote (SSH) project's git state would need
  // a separate shelled-out path, which is out of scope here.
  const localFolders = project && !project.host ? project.folders : [];
  const { data: gitInfoRows } = useAsyncList<{ folder: string; info: GitRepoInfo | null }>(
    () => Promise.all(localFolders.map(async (folder) => ({ folder, info: await readGitRepoInfo(folder).catch(() => null) }))),
    { deps: [localFolders.join(",")] },
  );
  const gitInfoByFolder = useMemo(() => new Map(gitInfoRows.map((r) => [r.folder, r.info])), [gitInfoRows]);
  const addableWorktrees = useMemo(() => {
    const existing = new Set(project?.folders ?? []);
    const seen = new Set<string>();
    const result: GitWorktreeInfo[] = [];
    for (const row of gitInfoRows) {
      for (const wt of row.info?.worktrees ?? []) {
        if (existing.has(wt.path) || seen.has(wt.path)) continue;
        seen.add(wt.path);
        result.push(wt);
      }
    }
    return result;
  }, [gitInfoRows, project?.folders]);

  if (!project) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3">
        <p className="font-mono text-xs text-muted-foreground">
          This project no longer exists — it may have been deleted.
        </p>
        <Button variant="outline" size="sm" onClick={onClose}>Back</Button>
      </div>
    );
  }
  const proj = project;
  const remoteHost = proj.host ?? pendingHost;

  const envCount = Object.keys(envFromRows(envRows)).length;
  const envSummary = envCount > 0 ? `${envCount} variable${envCount === 1 ? "" : "s"}` : "none set";
  const launchSummaryParts = [
    // model === "" is the explicit "no model" override (#507) — distinct from
    // undefined ("unset, inherit"), so it must not fold into the same filter
    // as the other falsy-means-unset fields below.
    launchDefaults.model === "" ? "no model" : launchDefaults.model,
    launchDefaults.planMode ? "plan mode" : undefined,
    launchDefaults.extraArgs ? "extra args" : undefined,
  ].filter((v): v is string => !!v);
  const launchSummary = launchSummaryParts.length > 0 ? launchSummaryParts.join(" · ") : "default";

  const runningCount = workspaces.filter((w) => layouts[w.id]).length;
  const blockedCount = workspaces.reduce((sum, w) => {
    const layout = layouts[w.id];
    if (!layout) return sum;
    return sum + countByStatus(collectLeaves(layout.root).map((l) => l.session), "blocked");
  }, 0);
  const folderCount = proj.folders.length;

  async function commitNameEdit() {
    const trimmed = nameDraft.trim();
    setEditingName(false);
    if (trimmed && trimmed !== proj.name) await renameProject(proj.id, trimmed);
    else setNameDraft(proj.name);
  }

  function cancelNameEdit() {
    setNameDraft(proj.name);
    setEditingName(false);
  }

  function startNameEdit() {
    setNameDraft(proj.name);
    setEditingName(true);
  }

  async function addWorktreesAsWorkspaces() {
    await runWithToast(
      async () => {
        for (const wt of addableWorktrees) {
          await createWorktreeWorkspace(proj, wt, addFolder, createWorkspace);
        }
      },
      `Added ${addableWorktrees.length} worktree workspace${addableWorktrees.length === 1 ? "" : "s"}`,
      "Couldn't add worktree workspaces",
    );
  }

  function selectNewWorkspaceFolder(folder: string) {
    setNewFolder(folder);
    if (!newNameTouched) setNewName(basename(folder));
  }

  async function pickLocalFolder() {
    const result = await open({ directory: true, multiple: false });
    if (typeof result !== "string") return;
    await addFolder(proj.id, result);
    if (creatingWorkspace) selectNewWorkspaceFolder(result);
  }

  async function commitRemoteFolder(folder: string) {
    // Add the folder before persisting the host choice: if this fails, the
    // project is left untouched instead of stranded as "remote, no folders".
    try {
      await addFolder(proj.id, folder);
      if (!proj.host && pendingHost) await updateProject(proj.id, { host: pendingHost });
    } catch (e) {
      console.error("Couldn't add folder", e);
      toast.error("Couldn't add folder", { description: parseError(e) });
      return;
    }
    if (creatingWorkspace) selectNewWorkspaceFolder(folder);
    setAddingFolder(false);
    setPendingHost(undefined);
  }

  async function handleRemoveFolder(folder: string) {
    const usedBy = workspaces.filter((w) => w.folder === folder).length;
    if (usedBy > 0) {
      const ok = await confirm({
        title: "Remove folder?",
        description:
          usedBy === 1
            ? "1 workspace still uses this folder. Remove it anyway?"
            : `${usedBy} workspaces still use this folder. Remove it anyway?`,
        confirmLabel: "Remove",
        destructive: true,
      });
      if (!ok) return;
    }
    await removeFolder(proj.id, folder);
    // Removing the last folder should revive the local-vs-host choice —
    // otherwise a remote project with zero folders can never go back.
    if (proj.host && proj.folders.length === 1) await updateProject(proj.id, { host: undefined });
  }

  async function handleDelete() {
    if (workspaces.length > 0) return;
    const hasSnippets = useSnippets.getState().snippets.some((s) => s.projectId === proj.id);
    const ok = await confirm({
      title: "Delete project?",
      description: `This cannot be undone.${hasSnippets ? " Its snippets stay, for all projects." : ""}`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    // Re-check against live state: workspaces is a render-time closure, and a
    // workspace can be created for this project while the dialog was open.
    if (useWorkspaces.getState().workspaces.some((w) => w.projectId === proj.id)) {
      toast.error("Couldn't delete project", { description: "It now has workspaces — move or delete them first." });
      return;
    }
    const deleted = await runWithToast(() => removeProject(proj.id), "Project deleted", "Couldn't delete project");
    if (deleted) onClose();
  }

  async function saveEnv(rows: EnvRow[]) {
    setEnvRows(rows);
    const env = envFromRows(rows);
    await updateProject(proj.id, { env: Object.keys(env).length ? env : undefined });
  }

  async function saveLaunchDefaults(next: LaunchOptions) {
    setLaunchDefaults(next);
    await updateProject(proj.id, { launchDefaults: next });
  }

  function toggleCreatingWorkspace() {
    if (!creatingWorkspace && proj.folders.length === 1 && !newFolder) selectNewWorkspaceFolder(proj.folders[0]);
    setCreatingWorkspace((v) => !v);
  }

  const launchDisabledReason = !newFolder ? "Pick a folder" : !newName.trim() ? "Name the workspace" : null;

  async function launchNewWorkspace() {
    if (launchDisabledReason) return;
    const id = await runWithRetryToast(
      () =>
        createWorkspace({
          name: newName.trim(),
          folder: newFolder,
          agentId: newAgentId,
          remoteHost: proj.host,
          projectId: proj.id,
        }),
      "Couldn't create workspace",
    );
    if (id === undefined) return;
    setCreatingWorkspace(false);
    setNewFolder("");
    setNewName("");
    setNewNameTouched(false);
    onLaunchWorkspace(id);
  }

  return (
    <PageFrame onBack={onClose}>
      {confirmDialogJsx}
      <SshHostDialog
        open={editingRemoteHost}
        onOpenChange={setEditingRemoteHost}
        host={sshHosts.find((h) => h.alias === remoteHost)}
      />
      <div className="flex flex-wrap items-center gap-2">
        {editingName ? (
          <Input
            ref={nameInputRef}
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => void commitNameEdit()}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                e.stopPropagation();
                cancelNameEdit();
              }
            }}
            className="h-9 max-w-sm text-xl font-semibold"
            aria-label="Project name"
          />
        ) : (
          <>
            <h1 className="text-xl font-semibold tracking-tight">{proj.name}</h1>
            <IconButton icon={Pencil} label="Rename project" size="md" onClick={startNameEdit} />
          </>
        )}
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-subtle-foreground">
        <span className="flex items-center gap-1">
          <MachineIndicator host={project.host} className="size-3.5" decorative />
          {project.host ?? "This machine"}
        </span>
        <span aria-hidden="true" className="text-faint-foreground">·</span>
        <span>{workspaces.length} workspace{workspaces.length === 1 ? "" : "s"}</span>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-1.5" role="group" aria-label="Project sections">
        {TABS.map(({ id, label }) => (
          <Button
            key={id}
            type="button"
            variant={tab === id ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </Button>
        ))}
      </div>

      {tab === "overview" && (
      <div className="mt-6 flex w-full max-w-4xl flex-col gap-6">
        <p className="font-mono text-xs text-subtle-foreground">
          {workspaces.length} workspace{workspaces.length === 1 ? "" : "s"} · {runningCount} running ·{" "}
          {blockedSessionLabel(blockedCount)} · {folderCount} folder{folderCount === 1 ? "" : "s"}
        </p>
        <section className="flex flex-col gap-2">
          <Eyebrow as="h2" tone="section">Folders</Eyebrow>
          <div className="flex flex-col gap-1.5">
            {proj.folders.map((f) => {
              const gitInfo = gitInfoByFolder.get(f);
              return (
                <div key={f} className="flex items-center gap-1.5">
                  <TruncatedText
                    value={f}
                    className="min-w-0 flex-1 rounded-md border border-border bg-muted/20 px-2 py-1 font-mono text-xs"
                  />
                  {gitInfo === null && <UnknownCountChip label="Couldn't read git details" />}
                  {gitInfo && (
                    <GitRepoBadge
                      info={gitInfo}
                      workspaceId={workspaces.find((w) => w.folder === f || w.folders?.includes(f))?.id}
                      folder={f}
                      onOpenWorkspace={onOpenWorkspace}
                    />
                  )}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <IconButton icon={X} label={`Remove ${f}`} size="md" onClick={() => void handleRemoveFolder(f)} />
                    </TooltipTrigger>
                    <TooltipContent>{`Remove ${f}`}</TooltipContent>
                  </Tooltip>
                </div>
              );
            })}
            {proj.folders.length === 0 && (
              <p className="font-mono text-xs text-subtle-foreground">
                No folders yet. Add the repo you want the agent to work in.
              </p>
            )}
            {proj.host && proj.folders.length > 0 && (
              <p className="font-mono text-xs text-subtle-foreground">
                Git details unavailable for remote projects.
              </p>
            )}
            {proj.folders.length === 0 && !proj.host && !addingFolder ? (
              <div className="flex flex-col gap-1.5">
                <AddFolderButton label="Add local folder…" onClick={() => void pickLocalFolder()} />
                {sshHosts.map((h) => (
                  <AddFolderButton
                    key={h.alias}
                    label={`Add folder on ${h.alias}…`}
                    onClick={() => { setPendingHost(h.alias); setAddingFolder(true); }}
                  />
                ))}
              </div>
            ) : addingFolder && remoteHost ? (
              <RemoteFolderForm
                host={remoteHost}
                onSelect={(folder) => void commitRemoteFolder(folder)}
                onEditHost={() => setEditingRemoteHost(true)}
                onCancel={() => { setAddingFolder(false); setPendingHost(undefined); }}
              />
            ) : proj.host ? (
              <AddFolderButton label="Add folder…" onClick={() => setAddingFolder(true)} />
            ) : (
              <AddFolderButton label="Add folder…" onClick={() => void pickLocalFolder()} />
            )}
            {addableWorktrees.length > 0 && (
              <AddFolderButton
                label={`Also add ${addableWorktrees.length} worktree${addableWorktrees.length === 1 ? "" : "s"} as workspaces`}
                onClick={() => void addWorktreesAsWorkspaces()}
              />
            )}
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <Eyebrow as="h2" tone="section">Recent</Eyebrow>
          {recentHistory.length === 0 ? (
            <p className="font-mono text-xs text-subtle-foreground">Workspaces you open show up here.</p>
          ) : (
            <ul className="flex flex-col">
              {recentHistory.map((entry, i) => (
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
          )}
        </section>
      </div>
      )}

      {tab === "workspaces" && (
      <div className="mt-6 flex w-full max-w-4xl flex-col gap-6">
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Eyebrow as="h2" tone="section">
              Workspaces ({workspaces.length})
            </Eyebrow>
            <div className="flex flex-wrap items-center gap-1.5">
              <ImportWorkspaceButton projectId={proj.id} />
              <Button variant="outline" size="sm" onClick={toggleCreatingWorkspace} className="gap-1.5">
                <Plus className="size-3.5" />
                New workspace
              </Button>
            </div>
          </div>

          {creatingWorkspace && (
            // Not itself interactive — an Escape-to-close listener bubbled up
            // from the real, natively-focusable controls inside.
            // eslint-disable-next-line jsx-a11y/no-static-element-interactions
            <div
              className="flex flex-col gap-3 rounded-md border border-border bg-muted/10 p-3"
              onKeyDown={onFormEscape(() => setCreatingWorkspace(false))}
            >
              <FormRow label="FOLDER" htmlFor="project-new-workspace-folder">
                {project.folders.length === 0 ? (
                  <AddFolderButton
                    label="Add a folder…"
                    onClick={() => (proj.host ? setAddingFolder(true) : void pickLocalFolder())}
                  />
                ) : (
                  <Select
                    value={newFolder}
                    onValueChange={selectNewWorkspaceFolder}
                  >
                    <SelectTrigger id="project-new-workspace-folder" className="w-full">
                      <SelectValue placeholder="Pick a folder…" />
                    </SelectTrigger>
                    <SelectContent>
                      {project.folders.map((f) => (
                        <SelectItem key={f} value={f}>
                          <TruncatedText value={f} className="font-mono text-xs" />
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </FormRow>
              <FormRow label="NAME" htmlFor="project-new-workspace-name">
                <Input
                  id="project-new-workspace-name"
                  value={newName}
                  onChange={(e) => { setNewName(e.target.value); setNewNameTouched(true); }}
                  onKeyDown={(e) => { if (e.key === "Enter") void launchNewWorkspace(); }}
                  placeholder="Workspace name"
                  ref={newWorkspaceNameRef}
                />
              </FormRow>
              <FormRow label="AGENT" htmlFor="project-new-workspace-agent" groupLabel>
                <AgentPicker
                  variant="grid"
                  selectedId={newAgentId}
                  onSelect={setNewAgentId}
                  aria-labelledby={formRowLabelId("project-new-workspace-agent")}
                />
              </FormRow>
              <ButtonWithReason
                disabled={!!launchDisabledReason}
                disabledReason={launchDisabledReason}
                onClick={() => void launchNewWorkspace()}
                containerClassName="mt-1"
              >
                Launch
              </ButtonWithReason>
            </div>
          )}

          {workspaces.length === 0 && !creatingWorkspace && (
            <p className="font-mono text-xs text-subtle-foreground">
              No workspaces yet — a workspace is one folder plus one agent.
            </p>
          )}

          {workspaces.length > 0 && (
          <ul className="flex flex-col overflow-hidden rounded-md border border-border/60">
            {workspaces.map((ws) => {
              const status = aggregateStatus(collectLeaves(layouts[ws.id]?.root ?? null).map((l) => l.session));
              return (
                <li
                  key={ws.id}
                  className={cn("group/ws-row flex w-full items-center gap-1.5 bg-surface-1/40 px-2.5 py-1.5", CONSOLE_ROW_DIVIDER)}
                >
                  <StatusDot status={status} />
                  <button
                    type="button"
                    onClick={() => onOpenWorkspace(ws.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left font-mono text-xs text-muted-foreground transition-colors hover:text-foreground focus-ring"
                  >
                    <TruncatedText value={ws.name} className="max-w-[40%] font-medium text-foreground" />
                    <TruncatedText value={agentLabel(ws.agentId)} className="shrink-0 text-subtle-foreground" />
                    <TruncatedText value={ws.folder} className="ml-auto text-subtle-foreground" />
                  </button>
                  <Button variant="ghost" size="sm" className="shrink-0" onClick={() => onOpenWorkspace(ws.id)}>
                    Open
                  </Button>
                  <Button variant="outline" size="sm" className="shrink-0 gap-1" onClick={() => onLaunchWorkspace(ws.id)}>
                    <Play className="size-3" aria-hidden="true" />
                    Launch
                  </Button>
                  <WorkspaceSettingsButton
                    workspace={ws}
                    icon={MoreHorizontal}
                    label={`${ws.name} actions`}
                    size="sm"
                    className="opacity-0 group-hover/ws-row:opacity-100 focus-visible:opacity-100"
                  />
                </li>
              );
            })}
          </ul>
          )}
        </section>
      </div>
      )}

      {tab === "settings" && (
      <div className="mt-6 w-full max-w-3xl">
      <ConsoleCard>
        <ConsoleCardHeader label="Project settings" />
        <div className="flex flex-col">
          <div className={cn("flex flex-col gap-2 px-3 py-3", CONSOLE_ROW_DIVIDER)}>
            <Eyebrow as="h2" id="project-default-agent-heading" tone="section">Default agent</Eyebrow>
            <AgentPicker
              variant="grid"
              selectedId={project.defaultAgentId}
              onSelect={(id) => void updateProject(project.id, { defaultAgentId: id })}
              aria-labelledby="project-default-agent-heading"
            />
          </div>

          <div className={cn("px-3 py-3", CONSOLE_ROW_DIVIDER)}>
            <ProjectCheckSettings key={project.id} project={project} />
          </div>

          <div className={cn("px-3 py-3", CONSOLE_ROW_DIVIDER)}>
            <CollapsibleSection title="Environment variables" defaultCollapsed summary={envSummary}>
              <p className="font-mono text-xs text-muted-foreground">
                Inherited by every workspace in this project — a workspace's own variables override these.
              </p>
              <EnvVarEditor rows={envRows} onChange={(rows) => void saveEnv(rows)} />
            </CollapsibleSection>
          </div>

          <div className={cn("px-3 py-3", CONSOLE_ROW_DIVIDER)}>
            <CollapsibleSection title="Launch defaults" defaultCollapsed summary={launchSummary}>
              <p className="font-mono text-xs text-muted-foreground">
                Inherited by every workspace in this project — a workspace's own launch defaults override these.
              </p>
              <LaunchControls
                agentId={proj.defaultAgentId}
                value={launchDefaults}
                onChange={(next) => void saveLaunchDefaults(next)}
                inheritedGlobal={globalLaunchDefaults}
              />
            </CollapsibleSection>
          </div>

          <div className={cn("flex flex-col gap-2 px-3 py-3", CONSOLE_ROW_DIVIDER)}>
            <Eyebrow as="h2" tone="section" className="text-destructive">Danger zone</Eyebrow>
            <ButtonWithReason
              variant="outline"
              size="sm"
              disabled={workspaces.length > 0}
              disabledReason="Move or delete this project's workspaces first"
              onClick={() => void handleDelete()}
              className="w-fit gap-1.5 text-destructive hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
              Delete project
            </ButtonWithReason>
          </div>
        </div>
      </ConsoleCard>
      </div>
      )}
    </PageFrame>
  );
}
