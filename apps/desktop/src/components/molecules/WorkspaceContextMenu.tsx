import { useState } from "react";
import { Pencil, Trash2, Bot, Download, Pin, PinOff, Variable, SlidersHorizontal, Bell, BellOff, FolderInput } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { useConfirm } from "@/lib/useConfirm";
import { WorkspaceEnvDialog } from "@/components/organisms/WorkspaceEnvDialog";
import { WorkspaceLaunchDefaultsDialog } from "@/components/organisms/WorkspaceLaunchDefaultsDialog";
import { WorkspaceGroupDialog } from "@/components/organisms/WorkspaceGroupDialog";

const WORKSPACE_FILE_FILTER = { name: "Atelier Workspace", extensions: ["json"] };

export type ContextMenuProps = {
  workspace: Workspace;
  onRename?: (e: React.MouseEvent) => void;
  onDelete?: (e: React.MouseEvent) => void;
};

export function WorkspaceContextMenu({ workspace, onRename, onDelete }: ContextMenuProps) {
  const updateAgent = useWorkspaces((s) => s.updateAgent);
  const togglePin = useWorkspaces((s) => s.togglePin);
  const toggleMute = useWorkspaces((s) => s.toggleMute);
  const { confirm, confirmDialogJsx } = useConfirm();
  const [envOpen, setEnvOpen] = useState(false);
  const [launchDefaultsOpen, setLaunchDefaultsOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);

  async function handleDelete(e: React.MouseEvent) {
    e.preventDefault();
    const ok = await confirm({
      title: "Delete workspace?",
      description: "This will close all sessions and cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (ok) onDelete?.(e);
  }

  async function handleExport() {
    const exportObj = {
      version: 1,
      name: workspace.name,
      folder: workspace.folder,
      agentId: workspace.agentId,
      remoteHost: workspace.remoteHost ?? null,
      env: workspace.env ?? {},
      setup: workspace.setup ?? null,
      run: workspace.run ?? null,
    };
    const path = await save({
      defaultPath: `${workspace.name}.atelier.json`,
      filters: [WORKSPACE_FILE_FILTER],
    });
    if (!path) return;
    await invoke("write_text_file", { path, content: JSON.stringify(exportObj, null, 2) });
  }

  return (
    <>
    <ContextMenuContent>
      {onRename && (
        <ContextMenuItem onClick={onRename}>
          <Pencil className="size-3" />
          Rename
        </ContextMenuItem>
      )}

      <ContextMenuItem onClick={() => void togglePin(workspace.id)}>
        {workspace.pinned ? <PinOff className="size-3" /> : <Pin className="size-3" />}
        {workspace.pinned ? "Unpin" : "Pin"}
      </ContextMenuItem>

      <ContextMenuItem onClick={() => void toggleMute(workspace.id)}>
        {workspace.muted ? <Bell className="size-3" /> : <BellOff className="size-3" />}
        {workspace.muted ? "Unmute notifications" : "Mute notifications"}
      </ContextMenuItem>

      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <Bot className="size-3" />
          Agent
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          <AgentPicker
            variant="menu"
            selectedId={workspace.agentId}
            onSelect={(id) => void updateAgent(workspace.id, id)}
          />
        </ContextMenuSubContent>
      </ContextMenuSub>

      <ContextMenuItem onClick={() => setEnvOpen(true)}>
        <Variable className="size-3" />
        Environment…
      </ContextMenuItem>

      <ContextMenuItem onClick={() => setLaunchDefaultsOpen(true)}>
        <SlidersHorizontal className="size-3" />
        Launch defaults…
      </ContextMenuItem>

      <ContextMenuItem onClick={() => setGroupOpen(true)}>
        <FolderInput className="size-3" />
        Move to project…
      </ContextMenuItem>

      <ContextMenuItem onClick={() => void handleExport()}>
        <Download className="size-3" />
        Export…
      </ContextMenuItem>

      {onDelete && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={(e) => void handleDelete(e)}
            className="text-destructive focus:text-destructive"
          >
            <Trash2 className="size-3" />
            Delete
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
    {confirmDialogJsx}
    <WorkspaceEnvDialog workspace={workspace} open={envOpen} onOpenChange={setEnvOpen} />
    <WorkspaceLaunchDefaultsDialog workspace={workspace} open={launchDefaultsOpen} onOpenChange={setLaunchDefaultsOpen} />
    <WorkspaceGroupDialog workspace={workspace} open={groupOpen} onOpenChange={setGroupOpen} />
    </>
  );
}
