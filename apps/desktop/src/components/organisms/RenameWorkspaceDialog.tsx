import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

type Props = {
  workspace: Workspace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function RenameWorkspaceDialog({ workspace, open, onOpenChange }: Props) {
  const rename = useWorkspaces((s) => s.rename);
  const [draft, setDraft] = useState(workspace.name);

  useEffect(() => {
    if (open) setDraft(workspace.name);
  }, [open, workspace.name]);

  async function save() {
    const next = draft.trim();
    if (!next) return;
    if (next !== workspace.name) await rename(workspace.id, next);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Rename workspace
          </DialogTitle>
        </DialogHeader>
        <Input
          id="rename-workspace-name"
          aria-label="Workspace name"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void save(); }}
          className="font-mono text-xs"
        />
        <DialogFooter>
          <Button onClick={() => void save()} disabled={!draft.trim()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
