import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { useProjects } from "@/store/projects";

type Props = {
  workspace: Workspace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function WorkspaceGroupDialog({ workspace, open, onOpenChange }: Props) {
  const setProject = useWorkspaces((s) => s.setProject);
  const projects = useProjects((s) => s.projects);
  const createProject = useProjects((s) => s.create);
  const [selected, setSelected] = useState(workspace.projectId);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const newNameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (creating) newNameInputRef.current?.focus();
  }, [creating]);

  useEffect(() => {
    if (open) {
      setSelected(workspace.projectId);
      setCreating(false);
      setNewName("");
    }
  }, [open, workspace.projectId]);

  async function handleCreate() {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const id = await createProject({
      name: trimmed,
      host: workspace.remoteHost,
      defaultAgentId: workspace.agentId,
    });
    setSelected(id);
    setCreating(false);
    setNewName("");
  }

  async function save() {
    if (!selected) return;
    await setProject(workspace.id, selected);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Move to project
          </DialogTitle>
          <p className="font-mono text-micro text-muted-foreground">
            Choose the project this workspace belongs to.
          </p>
        </DialogHeader>

        <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
          {projects.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelected(p.id)}
              className={cn(
                "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-xs transition-colors",
                selected === p.id
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-surface-1 hover:text-foreground",
              )}
            >
              {p.name}
            </button>
          ))}
        </div>

        {creating ? (
          <div className="flex items-center gap-2">
            <Input
              id="new-project-name"
              aria-label="New project name"
              ref={newNameInputRef}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void handleCreate(); }}
              placeholder="Project name"
              className="font-mono text-xs"
            />
            <Button variant="outline" size="sm" onClick={() => void handleCreate()}>
              Create
            </Button>
          </div>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setCreating(true)} className="justify-start gap-2">
            <Plus className="size-3.5" />
            New project…
          </Button>
        )}

        <DialogFooter>
          <Button onClick={() => void save()} disabled={!selected}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
