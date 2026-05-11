import { useState, useEffect } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { Folder, Monitor, Server } from "lucide-react";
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
import { RemoteFolderPicker } from "@/components/RemoteFolderPicker";
import { AGENTS, type AgentId, type SshHost } from "@/lib/agents";
import { useWorkspaces } from "@/store/workspaces";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const LOCAL = "__local__";

function basename(path: string): string {
  const normalized = path.replace(/[/\\]+$/, "");
  const parts = normalized.split(/[/\\]/);
  return parts[parts.length - 1] ?? "";
}

export function NewWorkspaceDialog({ open: isOpen, onOpenChange }: Props) {
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);

  const [sshHosts, setSshHosts] = useState<SshHost[]>([]);
  const [machine, setMachine] = useState<string>(LOCAL);
  const [folder, setFolder] = useState<string>("");
  const [name, setName] = useState<string>("");
  const [agentId, setAgentId] = useState<AgentId>("claude");
  const [nameTouched, setNameTouched] = useState(false);

  useEffect(() => {
    if (isOpen) {
      invoke<SshHost[]>("read_ssh_hosts")
        .then(setSshHosts)
        .catch(() => setSshHosts([]));
    }
  }, [isOpen]);

  const isRemote = machine !== LOCAL;

  function reset() {
    setMachine(LOCAL);
    setFolder("");
    setName("");
    setAgentId("claude");
    setNameTouched(false);
  }

  function handleFolderChange(path: string) {
    setFolder(path);
    if (!nameTouched) setName(basename(path));
  }

  async function pickLocalFolder() {
    const result = await open({ directory: true, multiple: false });
    if (typeof result !== "string") return;
    handleFolderChange(result);
  }

  function handleMachineChange(value: string) {
    setMachine(value);
    setFolder("");
    if (!nameTouched) setName("");
  }

  async function submit() {
    if (!folder || !name.trim()) return;
    const remoteHost = isRemote ? machine : undefined;
    const id = await create({ name: name.trim(), folder, agentId, remoteHost });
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
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New workspace</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {/* Machine selector */}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ws-machine">Machine</Label>
            <Select value={machine} onValueChange={handleMachineChange}>
              <SelectTrigger id="ws-machine" className="w-full">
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
                      {h.hostname && (
                        <span className="text-muted-foreground">({h.hostname})</span>
                      )}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Folder */}
          <div className="flex flex-col gap-1.5">
            <Label>Folder</Label>
            {isRemote ? (
              <RemoteFolderPicker
                host={machine}
                value={folder}
                onChange={handleFolderChange}
              />
            ) : (
              <Button
                variant="outline"
                onClick={pickLocalFolder}
                className="justify-start gap-2"
              >
                <Folder className="size-4" />
                {folder ? (
                  <span className="max-w-[40ch] truncate font-mono text-xs">{folder}</span>
                ) : (
                  <span className="text-muted-foreground">Pick folder…</span>
                )}
              </Button>
            )}
          </div>

          {/* Name */}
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

          {/* Agent */}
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
