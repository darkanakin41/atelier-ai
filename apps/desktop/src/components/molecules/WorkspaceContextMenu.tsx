import { useMemo, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Pencil, Trash2, Bot, Download, Pin, PinOff, Variable, SlidersHorizontal, Bell, BellOff, FolderInput } from "lucide-react";
import { confirmAndExportWorkspace } from "@/lib/exportWorkspace";
import { MENU_PRIMITIVES, type MenuKind } from "@/lib/menuPrimitives";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { collectLeaves } from "@/lib/paneTree";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { useConfirm } from "@/lib/useConfirm";
import { WorkspaceLaunchDefaultsDialog } from "@/components/organisms/WorkspaceLaunchDefaultsDialog";
import { WorkspaceGroupDialog } from "@/components/organisms/WorkspaceGroupDialog";

// Named consequences beat a generic "all sessions" warning: the count is what
// the user actually loses, and zero reads as reassurance rather than a threat.
export function workspaceDeleteDescription(sessionCount: number): string {
  if (sessionCount > 0) {
    return `This will close ${sessionCount} session${sessionCount === 1 ? "" : "s"} and cannot be undone.`;
  }
  return "This workspace has no live sessions. The workspace will be removed.";
}

export type WorkspaceMenuAction = { label: string; icon: LucideIcon; onSelect: () => void };

export type ContextMenuProps = {
  workspace: Workspace;
  onRename?: (e: React.MouseEvent) => void;
  onDelete?: (e: React.MouseEvent) => void;
  // Selects the workspace so its config panel — the "Environment…" item's
  // target — is actually on screen (#334). Omitted when the menu is already
  // rendered for the active workspace.
  onOpen?: () => void;
  kind?: MenuKind;
  // Listed first — the title bar folds its workspace actions in here when
  // the window is too narrow to show them as buttons (#528).
  extraActions?: WorkspaceMenuAction[];
};

export function WorkspaceContextMenu({ workspace, onRename, onDelete, onOpen, kind = "context", extraActions = [] }: ContextMenuProps) {
  const Menu = MENU_PRIMITIVES[kind];
  const updateAgent = useWorkspaces((s) => s.updateAgent);
  const togglePin = useWorkspaces((s) => s.togglePin);
  const toggleMute = useWorkspaces((s) => s.toggleMute);
  const revealPanel = useWorkspaces((s) => s.revealPanel);
  const requestEnvEdit = useWorkspaces((s) => s.requestEnvEdit);
  // Select the root only — `collectLeaves` then counts inside useMemo, so a
  // sibling workspace's layout change doesn't recompute this menu.
  const layoutRoot = useWorkspaces((s) => s.layouts?.[workspace.id]?.root ?? null);
  const sessionCount = useMemo(() => collectLeaves(layoutRoot).length, [layoutRoot]);
  const { confirm, confirmDialogJsx } = useConfirm();
  const [launchDefaultsOpen, setLaunchDefaultsOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);

  function handleEditEnvironment() {
    onOpen?.();
    revealPanel(workspace.id);
    requestEnvEdit(workspace.id);
  }

  async function handleDelete(e: React.MouseEvent) {
    const ok = await confirm({
      title: "Delete workspace?",
      description: workspaceDeleteDescription(sessionCount),
      confirmLabel: "Delete",
      destructive: true,
    });
    if (ok) onDelete?.(e);
  }

  return (
    <>
    <Menu.Content>
      {extraActions.length > 0 && (
        <>
          {extraActions.map(({ label, icon: Icon, onSelect }) => (
            <Menu.Item key={label} onClick={onSelect}>
              <Icon className="size-3" />
              {label}
            </Menu.Item>
          ))}
          <Menu.Separator />
        </>
      )}
      {onRename && (
        <Menu.Item onClick={onRename}>
          <Pencil className="size-3" />
          Rename
        </Menu.Item>
      )}

      <Menu.Item onClick={() => void togglePin(workspace.id)}>
        {workspace.pinned ? <PinOff className="size-3" /> : <Pin className="size-3" />}
        {workspace.pinned ? "Unpin" : "Pin"}
      </Menu.Item>

      <Menu.Item onClick={() => void toggleMute(workspace.id)}>
        {workspace.muted ? <Bell className="size-3" /> : <BellOff className="size-3" />}
        {workspace.muted ? "Unmute notifications" : "Mute notifications"}
      </Menu.Item>

      <Menu.Sub>
        <Menu.SubTrigger>
          <Bot className="size-3" />
          Agent
        </Menu.SubTrigger>
        <Menu.SubContent>
          <AgentPicker
            variant="menu"
            item={Menu.Item}
            selectedId={workspace.agentId}
            onSelect={(id) => void updateAgent(workspace.id, id)}
          />
        </Menu.SubContent>
      </Menu.Sub>

      <Menu.Item onClick={handleEditEnvironment}>
        <Variable className="size-3" />
        Environment…
      </Menu.Item>

      <Menu.Item onClick={() => setLaunchDefaultsOpen(true)}>
        <SlidersHorizontal className="size-3" />
        Launch defaults…
      </Menu.Item>

      <Menu.Item onClick={() => setGroupOpen(true)}>
        <FolderInput className="size-3" />
        Move to project…
      </Menu.Item>

      <Menu.Item onClick={() => void confirmAndExportWorkspace(workspace, confirm)}>
        <Download className="size-3" />
        Export…
      </Menu.Item>

      {onDelete && (
        <>
          <Menu.Separator />
          <Menu.Item
            onClick={(e) => void handleDelete(e)}
            variant="destructive"
          >
            <Trash2 className="size-3" />
            Delete
          </Menu.Item>
        </>
      )}
    </Menu.Content>
    {confirmDialogJsx}
    <WorkspaceLaunchDefaultsDialog workspace={workspace} open={launchDefaultsOpen} onOpenChange={setLaunchDefaultsOpen} />
    <WorkspaceGroupDialog workspace={workspace} open={groupOpen} onOpenChange={setGroupOpen} />
    </>
  );
}
