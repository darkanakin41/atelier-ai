import { useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { ArrowLeft, X, Plus, Trash2 } from "lucide-react";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IconButton } from "@/components/atoms/IconButton";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormRow, formRowLabelId } from "@/components/molecules/FormRow";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { RecentCard } from "@/components/molecules/RecentCard";
import { AddFolderButton } from "@/components/molecules/AddFolderButton";
import { RemoteFolderPicker } from "@/components/RemoteFolderPicker";
import { ImportWorkspaceButton } from "@/components/atoms/ImportWorkspaceButton";
import { useProjects } from "@/store/projects";
import { useWorkspaces } from "@/store/workspaces";
import { useSshHosts } from "@/store/sshHosts";
import { basename } from "@/lib/basename";
import { useConfirm } from "@/lib/useConfirm";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { runWithToast } from "@/lib/runWithToast";
import type { AgentId } from "@/lib/agents";

type Props = {
  projectId: string;
  onClose: () => void;
  onOpenWorkspace: (id: string) => void;
  onLaunchWorkspace: (id: string) => void;
};

export function ProjectScreen({ projectId, onClose, onOpenWorkspace, onLaunchWorkspace }: Props) {
  const project = useProjects((s) => s.projects.find((p) => p.id === projectId));
  const renameProject = useProjects((s) => s.rename);
  const updateProject = useProjects((s) => s.update);
  const addFolder = useProjects((s) => s.addFolder);
  const removeFolder = useProjects((s) => s.removeFolder);
  const removeProject = useProjects((s) => s.remove);
  const { confirm, confirmDialogJsx } = useConfirm();

  const sshHosts = useSshHosts((s) => s.hosts);

  const allWorkspaces = useWorkspaces((s) => s.workspaces);
  const workspaces = useMemo(
    () => allWorkspaces.filter((w) => w.projectId === projectId),
    [allWorkspaces, projectId],
  );
  const workspaceById = useMemo(() => new Map(allWorkspaces.map((w) => [w.id, w])), [allWorkspaces]);
  const liveIds = useMemo(() => new Set(allWorkspaces.map((w) => w.id)), [allWorkspaces]);
  const createWorkspace = useWorkspaces((s) => s.create);
  const layouts = useWorkspaces((s) => s.layouts);
  const allHistory = useWorkspaces((s) => s.history);
  const recentHistory = useMemo(
    () => allHistory.filter((h) => h.projectId === projectId),
    [allHistory, projectId],
  );
  const removeHistoryEntry = useWorkspaces((s) => s.removeHistoryEntry);

  const [nameDraft, setNameDraft] = useState(project?.name ?? "");
  const [addingFolder, setAddingFolder] = useState(false);
  const [remoteFolderDraft, setRemoteFolderDraft] = useState("");
  const [pendingHost, setPendingHost] = useState<string | undefined>(undefined);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [newFolder, setNewFolder] = useState("");
  const [newName, setNewName] = useState("");
  const [newNameTouched, setNewNameTouched] = useState(false);
  const [newAgentId, setNewAgentId] = useState<AgentId>(project?.defaultAgentId ?? "claude");

  useEscapeToClose(onClose);

  if (!project) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3">
        <p className="font-mono text-xs text-muted-foreground">Project not found.</p>
        <Button variant="outline" size="sm" onClick={onClose}>Back</Button>
      </div>
    );
  }
  const proj = project;
  const remoteHost = proj.host ?? pendingHost;

  async function pickLocalFolder() {
    const result = await open({ directory: true, multiple: false });
    if (typeof result !== "string") return;
    await addFolder(proj.id, result);
  }

  async function commitRemoteFolder() {
    if (!remoteFolderDraft) return;
    // Add the folder before persisting the host choice: if this fails, the
    // project is left untouched instead of stranded as "remote, no folders".
    await addFolder(proj.id, remoteFolderDraft);
    if (!proj.host && pendingHost) await updateProject(proj.id, { host: pendingHost });
    setAddingFolder(false);
    setRemoteFolderDraft("");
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
    const ok = await confirm({
      title: "Delete project?",
      description: "This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    // Re-check against live state: workspaces is a render-time closure, and a
    // workspace can be created for this project while the dialog was open.
    if (useWorkspaces.getState().workspaces.some((w) => w.projectId === proj.id)) {
      toast.error("Could not delete project", { description: "It now has workspaces — move or delete them first." });
      return;
    }
    const deleted = await runWithToast(() => removeProject(proj.id), "Project deleted", "Could not delete project");
    if (deleted) onClose();
  }

  async function launchNewWorkspace() {
    if (!newFolder || !newName.trim()) return;
    const id = await createWorkspace({
      name: newName.trim(),
      folder: newFolder,
      agentId: newAgentId,
      remoteHost: proj.host,
      projectId: proj.id,
    });
    setCreatingWorkspace(false);
    setNewFolder("");
    setNewName("");
    setNewNameTouched(false);
    onLaunchWorkspace(id);
  }

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto px-12 py-10">
      {confirmDialogJsx}
      <Eyebrow as="h1" className="sr-only">{proj.name}</Eyebrow>
      <Eyebrow
        as="button"
        type="button"
        onClick={onClose}
        size="md"
        tone="field"
        className="mb-4 flex w-fit items-center gap-1.5 hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" />
        Back
      </Eyebrow>

      <div className="flex max-w-xl flex-col gap-6">
        <div className="flex items-center gap-2">
          <Input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => {
              const trimmed = nameDraft.trim();
              if (trimmed && trimmed !== project.name) void renameProject(project.id, trimmed);
              else setNameDraft(project.name);
            }}
            className="h-9 max-w-sm text-xl font-semibold"
            aria-label="Project name"
          />
          <span className="flex items-center gap-1 font-mono text-micro text-subtle-foreground">
            <MachineIndicator host={project.host} className="size-3.5" />
            {project.host ?? "This machine"}
          </span>
        </div>

        <section className="flex flex-col gap-2">
          <Eyebrow as="h2" tone="section">Folders</Eyebrow>
          <div className="flex flex-col gap-1.5">
            {proj.folders.map((f) => (
              <div key={f} className="flex items-center gap-1.5">
                <span className="min-w-0 flex-1 truncate rounded border border-border bg-muted/20 px-2 py-1 font-mono text-xs">
                  {f}
                </span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <IconButton icon={X} label={`Remove ${f}`} size="md" onClick={() => void handleRemoveFolder(f)} />
                  </TooltipTrigger>
                  <TooltipContent>{`Remove ${f}`}</TooltipContent>
                </Tooltip>
              </div>
            ))}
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
              <div className="flex flex-col gap-2">
                <RemoteFolderPicker host={remoteHost} value={remoteFolderDraft} onChange={setRemoteFolderDraft} />
                <div className="flex gap-1.5">
                  <Button size="sm" disabled={!remoteFolderDraft} onClick={() => void commitRemoteFolder()}>
                    Add
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => { setAddingFolder(false); setRemoteFolderDraft(""); setPendingHost(undefined); }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : proj.host ? (
              <AddFolderButton label="Add folder…" onClick={() => setAddingFolder(true)} />
            ) : (
              <AddFolderButton label="Add folder…" onClick={() => void pickLocalFolder()} />
            )}
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <Eyebrow as="h2" id="project-default-agent-heading" tone="section">Default agent</Eyebrow>
          <AgentPicker
            variant="grid"
            selectedId={project.defaultAgentId}
            onSelect={(id) => void updateProject(project.id, { defaultAgentId: id })}
            aria-labelledby="project-default-agent-heading"
          />
        </section>

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <Eyebrow as="h2" tone="section">
              Workspaces ({workspaces.length})
            </Eyebrow>
            <div className="flex items-center gap-1.5">
              <ImportWorkspaceButton projectId={proj.id} />
              <Button variant="outline" size="sm" onClick={() => setCreatingWorkspace((v) => !v)} className="gap-1.5">
                <Plus className="size-3.5" />
                New workspace
              </Button>
            </div>
          </div>

          {creatingWorkspace && (
            <div className="flex flex-col gap-3 rounded border border-border bg-muted/10 p-3">
              <FormRow label="FOLDER" htmlFor="project-new-workspace-folder">
                {project.folders.length === 0 ? (
                  <p className="font-mono text-micro text-muted-foreground">Add a folder above first.</p>
                ) : (
                  <Select
                    value={newFolder}
                    onValueChange={(v) => { setNewFolder(v); if (!newNameTouched) setNewName(basename(v)); }}
                  >
                    <SelectTrigger id="project-new-workspace-folder" className="w-full">
                      <SelectValue placeholder="Pick a folder…" />
                    </SelectTrigger>
                    <SelectContent>
                      {project.folders.map((f) => (
                        <SelectItem key={f} value={f}>
                          <span className="truncate font-mono text-xs">{f}</span>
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
              <Button
                disabled={!newFolder || !newName.trim()}
                onClick={() => void launchNewWorkspace()}
                className="mt-1"
              >
                Launch
              </Button>
            </div>
          )}

          <ul className="flex flex-col gap-1">
            {workspaces.map((ws) => (
              <li key={ws.id}>
                <button
                  type="button"
                  onClick={() => onOpenWorkspace(ws.id)}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-xs text-muted-foreground transition-colors hover:bg-surface-1 hover:text-foreground"
                >
                  {ws.name}
                  <span className="ml-auto truncate text-subtle-foreground">{ws.folder}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-2">
          <Eyebrow as="h2" tone="section">Recent</Eyebrow>
          {recentHistory.length === 0 ? (
            <p className="font-mono text-micro text-subtle-foreground">No history yet.</p>
          ) : (
            <ul className="flex flex-col">
              {recentHistory.map((snap, i) => {
                const exists = liveIds.has(snap.id);
                return (
                  <RecentCard
                    key={snap.id}
                    snapshot={snap}
                    exists={exists}
                    running={!!layouts[snap.id]}
                    pinned={workspaceById.get(snap.id)?.pinned}
                    index={i}
                    onOpen={() => {
                      if (exists) {
                        onOpenWorkspace(snap.id);
                        return;
                      }
                      void createWorkspace({
                        name: snap.name,
                        folder: snap.folder,
                        agentId: snap.agentId,
                        remoteHost: snap.remoteHost,
                        projectId: proj.id,
                      }).then(onOpenWorkspace);
                    }}
                    onDismiss={() => void removeHistoryEntry(snap.id)}
                  />
                );
              })}
            </ul>
          )}
        </section>

        <section className="flex flex-col gap-2 border-t border-border/40 pt-5">
          <Button
            variant="outline"
            size="sm"
            disabled={workspaces.length > 0}
            onClick={() => void handleDelete()}
            title={workspaces.length > 0 ? "Move or delete this project's workspaces first" : undefined}
            className="w-fit gap-1.5 text-destructive hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
            Delete project
          </Button>
        </section>
      </div>
    </div>
  );
}
