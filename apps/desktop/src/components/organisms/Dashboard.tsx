import { useMemo, useState } from "react";
import { Plus, Server, Monitor, FolderOpen } from "lucide-react";
import { toast } from "sonner";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { FolderDropOverlay } from "@/components/atoms/FolderDropOverlay";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormRow, formRowLabelId } from "@/components/molecules/FormRow";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { useProjects } from "@/store/projects";
import { useWorkspaces } from "@/store/workspaces";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useDragOverlay } from "@/lib/useDragOverlay";
import { extractDroppedFolderPaths, openFoldersAsWorkspaces, OpenFoldersError } from "@/lib/openFolderWorkspace";

const LOCAL = "__local__";

type Props = {
  onOpenProject: (projectId: string) => void;
  onOpenFolder: () => void;
  onAddSshHost: () => void;
};

export function Dashboard({ onOpenProject, onOpenFolder, onAddSshHost }: Props) {
  const projects = useProjects((s) => s.projects);
  const createProject = useProjects((s) => s.create);
  const allWorkspaces = useWorkspaces((s) => s.workspaces);
  const createWorkspace = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);
  const sshHosts = useSshHosts((s) => s.hosts);
  const defaultAgentId = useSettings((s) => s.defaultAgentId);

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [machine, setMachine] = useState(LOCAL);
  const [agentId, setAgentId] = useState<AgentId>(defaultAgentId);

  const folderDrag = useDragOverlay();
  // Tauri's own native drag-drop API (getCurrentWebview().onDragDropEvent)
  // is unavailable here: dragDropEnabled is off in tauri.conf.json so that
  // the file-explorer-to-terminal drag (#223) keeps working on Windows/
  // WebView2, where enabling it disables in-page HTML5 drag-and-drop
  // entirely. So this reads the OS drop through the ordinary browser drag
  // events instead, the same as SessionPane's file drag — see
  // extractDroppedFolderPaths for how the real filesystem path is read off
  // of it.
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
    if (folders.length === 0) return;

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

  async function submit() {
    if (!name.trim()) return;
    const remoteHost = machine !== LOCAL ? machine : undefined;
    const id = await createProject({ name: name.trim(), host: remoteHost, defaultAgentId: agentId });
    setCreating(false);
    setName("");
    setMachine(LOCAL);
    setAgentId(defaultAgentId);
    onOpenProject(id);
  }

  // An SSH host configured but no project yet means the user is mid-way
  // through the "remote machine" secondary flow — drop them into the full
  // dashboard (with its MACHINE-picking New project form) rather than back
  // into the local-only first-run screen, which has no way to open a
  // workspace on that host.
  const isFirstRun = projects.length === 0 && sshHosts.length === 0;

  if (isFirstRun) {
    return (
      <div
        className="relative flex h-full w-full flex-col items-start justify-center overflow-y-auto px-12 py-10"
        {...dropHandlers}
      >
        {folderDrag.active && <FolderDropOverlay />}
        <div className="flex max-w-md flex-col gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Atelier</h1>
          <p className="font-mono text-xs text-muted-foreground">
            Pick a folder. Atelier starts Claude Code in it.
          </p>
          <Button onClick={onOpenFolder} className="w-fit gap-1.5">
            <FolderOpen className="size-3.5" />
            Open a folder...
          </Button>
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
          <div className="flex max-w-sm flex-col gap-3 rounded border border-border bg-muted/10 p-4">
            <FormRow label="NAME" htmlFor="dashboard-new-project-name">
              <Input
                id="dashboard-new-project-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
                placeholder="Project name"
                autoFocus
              />
            </FormRow>
            <FormRow label="MACHINE" htmlFor="dashboard-new-project-machine">
              <Select value={machine} onValueChange={setMachine}>
                <SelectTrigger id="dashboard-new-project-machine" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={LOCAL}>
                    <span className="flex items-center gap-2">
                      <Monitor className="size-3.5" />
                      This machine
                    </span>
                  </SelectItem>
                  {sshHosts.map((h) => (
                    <SelectItem key={h.alias} value={h.alias}>
                      <span className="flex items-center gap-2">
                        <Server className="size-3.5" />
                        {h.alias}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormRow>
            <FormRow label="DEFAULT AGENT" htmlFor="dashboard-new-project-agent" groupLabel>
              <AgentPicker
                variant="grid"
                selectedId={agentId}
                onSelect={setAgentId}
                aria-labelledby={formRowLabelId("dashboard-new-project-agent")}
              />
            </FormRow>
            <div className="flex gap-1.5">
              <Button disabled={!name.trim()} onClick={() => void submit()}>
                Create
              </Button>
              <Button variant="outline" onClick={() => setCreating(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex gap-1.5">
            <Button onClick={onOpenFolder} className="gap-1.5">
              <FolderOpen className="size-3.5" />
              Open a folder
            </Button>
            <Button variant="outline" onClick={() => setCreating(true)} className="gap-1.5">
              <Plus className="size-3.5" />
              New project
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
        {projects.map((p) => {
          const stats = statsByProject.get(p.id);
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onOpenProject(p.id)}
              className="flex flex-col gap-2 rounded border border-border bg-card/40 p-4 text-left transition-colors hover:bg-surface-1"
            >
              <div className="flex items-center gap-2">
                <MachineIndicator host={p.host} className="size-3.5 shrink-0 text-subtle-foreground" />
                <span className="truncate font-mono text-sm font-semibold">{p.name}</span>
              </div>
              <div className="flex items-center gap-3 font-mono text-micro text-subtle-foreground">
                <span>{stats?.count ?? 0} workspace{(stats?.count ?? 0) === 1 ? "" : "s"}</span>
                {stats && stats.agents.length > 0 && (
                  <span className="truncate">{stats.agents.map((id) => AGENTS[id]?.label ?? id).join(", ")}</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
