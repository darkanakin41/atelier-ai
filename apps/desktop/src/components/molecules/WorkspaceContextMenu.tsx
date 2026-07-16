import { useState } from "react";
import { Pencil, Trash2, Check, Bot, Download, Pin, PinOff, Variable } from "lucide-react";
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
import { AGENTS, type AgentId } from "@/lib/agents";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { useAgentAvailability, agentAvailabilityDisplay, isAgentAvailable } from "@/store/agentAvailability";
import { useConfirm } from "@/lib/useConfirm";
import { WorkspaceEnvDialog } from "@/components/organisms/WorkspaceEnvDialog";

const WORKSPACE_FILE_FILTER = { name: "Atelier Workspace", extensions: ["json"] };

export type ContextMenuProps = {
  workspace: Workspace;
  onRename?: (e: React.MouseEvent) => void;
  onDelete?: (e: React.MouseEvent) => void;
};

export function WorkspaceContextMenu({ workspace, onRename, onDelete }: ContextMenuProps) {
  const updateAgent = useWorkspaces((s) => s.updateAgent);
  const togglePin = useWorkspaces((s) => s.togglePin);
  const agentAvailability = useAgentAvailability((s) => s.availability);
  const { confirm, confirmDialogJsx } = useConfirm();
  const [envOpen, setEnvOpen] = useState(false);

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

      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <Bot className="size-3" />
          Agent
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {Object.entries(AGENTS).map(([id, def]) => {
            const { label, disabled, title } = agentAvailabilityDisplay(
              def.label,
              isAgentAvailable(agentAvailability, id as AgentId),
            );
            return (
              <ContextMenuItem
                key={id}
                disabled={disabled}
                title={title}
                onClick={() => { if (!disabled) void updateAgent(workspace.id, id as AgentId); }}
              >
                {id === workspace.agentId && <Check className="size-3" />}
                <span className={id !== workspace.agentId ? "pl-[15px]" : ""}>{label}</span>
              </ContextMenuItem>
            );
          })}
        </ContextMenuSubContent>
      </ContextMenuSub>

      <ContextMenuItem onClick={() => setEnvOpen(true)}>
        <Variable className="size-3" />
        Environment…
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
    </>
  );
}
