import { useState } from "react";
import { Pencil, Trash2, Bot, Download, Pin, PinOff, Variable, SlidersHorizontal, Bell, BellOff, FolderInput } from "lucide-react";
import { exportWorkspace } from "@/lib/exportWorkspace";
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
import { WorkspaceLaunchDefaultsDialog } from "@/components/organisms/WorkspaceLaunchDefaultsDialog";
import { WorkspaceGroupDialog } from "@/components/organisms/WorkspaceGroupDialog";

export type ContextMenuProps = {
  workspace: Workspace;
  onRename?: (e: React.MouseEvent) => void;
  onDelete?: (e: React.MouseEvent) => void;
  // Selects the workspace so its config panel — the "Environment…" item's
  // target — is actually on screen (#334). Omitted when the menu is already
  // rendered for the active workspace.
  onOpen?: () => void;
};

export function WorkspaceContextMenu({ workspace, onRename, onDelete, onOpen }: ContextMenuProps) {
  const updateAgent = useWorkspaces((s) => s.updateAgent);
  const togglePin = useWorkspaces((s) => s.togglePin);
  const toggleMute = useWorkspaces((s) => s.toggleMute);
  const revealPanel = useWorkspaces((s) => s.revealPanel);
  const requestEnvEdit = useWorkspaces((s) => s.requestEnvEdit);
  const { confirm, confirmDialogJsx } = useConfirm();
  const [launchDefaultsOpen, setLaunchDefaultsOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);

  function handleEditEnvironment() {
    onOpen?.();
    revealPanel(workspace.id);
    requestEnvEdit(workspace.id);
  }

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

      {!workspace.remoteHost && (
        <ContextMenuItem onClick={handleEditEnvironment}>
          <Variable className="size-3" />
          Environment…
        </ContextMenuItem>
      )}

      <ContextMenuItem onClick={() => setLaunchDefaultsOpen(true)}>
        <SlidersHorizontal className="size-3" />
        Launch defaults…
      </ContextMenuItem>

      <ContextMenuItem onClick={() => setGroupOpen(true)}>
        <FolderInput className="size-3" />
        Move to project…
      </ContextMenuItem>

      <ContextMenuItem onClick={() => void exportWorkspace(workspace)}>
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
    <WorkspaceLaunchDefaultsDialog workspace={workspace} open={launchDefaultsOpen} onOpenChange={setLaunchDefaultsOpen} />
    <WorkspaceGroupDialog workspace={workspace} open={groupOpen} onOpenChange={setGroupOpen} />
    </>
  );
}
