import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Folder } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useWorkspaces } from "@/store/workspaces";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function basename(path: string): string {
  const normalized = path.replace(/[/\\]+$/, "");
  const parts = normalized.split(/[/\\]/);
  return parts[parts.length - 1] ?? "";
}

export function NewWorkspaceDialog({ open: isOpen, onOpenChange }: Props) {
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);

  const [folder, setFolder] = useState<string>("");
  const [name, setName] = useState<string>("");
  const [agentId, setAgentId] = useState<AgentId>("claude");
  const [nameTouched, setNameTouched] = useState(false);

  function reset() {
    setFolder("");
    setName("");
    setAgentId("claude");
    setNameTouched(false);
  }

  async function pickFolder() {
    const result = await open({ directory: true, multiple: false });
    if (typeof result !== "string") return;
    setFolder(result);
    if (!nameTouched) setName(basename(result));
  }

  async function submit() {
    if (!folder || !name.trim()) return;
    const id = await create({ name: name.trim(), folder, agentId });
    openWorkspace(id);
    reset();
    onOpenChange(false);
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New workspace</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ws-folder">Folder</Label>
            <Button
              id="ws-folder"
              variant="outline"
              onClick={pickFolder}
              className="justify-start gap-2"
            >
              <Folder className="size-4" />
              {folder ? (
                <span className="max-w-[40ch] truncate font-mono text-xs">{folder}</span>
              ) : (
                <span className="text-muted-foreground">Pick folder…</span>
              )}
            </Button>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ws-name">Name</Label>
            <Input
              id="ws-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              placeholder="Workspace name"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ws-agent">Agent</Label>
            <Select value={agentId} onValueChange={(v) => setAgentId(v as AgentId)}>
              <SelectTrigger id="ws-agent" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(AGENTS).map(([id, def]) => (
                  <SelectItem key={id} value={id}>
                    {def.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!folder || !name.trim()} onClick={submit}>
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
