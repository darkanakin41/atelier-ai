import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IconButton } from "@/components/atoms/IconButton";
import { WorkspaceContextMenu } from "@/components/molecules/WorkspaceContextMenu";
import { RenameWorkspaceDialog } from "@/components/organisms/RenameWorkspaceDialog";
import { useDeleteWorkspace } from "@/lib/useDeleteWorkspace";
import { openContextMenuFromClick } from "@/lib/openContextMenuFromClick";
import type { Workspace } from "@/store/workspaces";

type Props = {
  workspace: Workspace;
  icon: LucideIcon;
  label: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
  // Wraps the button in a Tooltip showing this text — omit for a row where
  // the workspace name is already visible as plain text.
  tooltip?: string;
  // Navigates to the workspace before the menu's "Environment…" item reveals
  // its config panel — needed when this button sits on a row for a
  // workspace that isn't the one currently on screen (#334).
  onOpen?: () => void;
};

export function WorkspaceSettingsButton({ workspace, icon, label, size = "lg", className, tooltip, onOpen }: Props) {
  const [renameOpen, setRenameOpen] = useState(false);
  const deleteWorkspace = useDeleteWorkspace();
  const trigger = (
    <ContextMenuTrigger asChild>
      <IconButton
        icon={icon}
        label={label}
        size={size}
        className={className}
        aria-haspopup="menu"
        onClick={openContextMenuFromClick}
      />
    </ContextMenuTrigger>
  );

  return (
    <ContextMenu>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent>{tooltip}</TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}
      <WorkspaceContextMenu
        workspace={workspace}
        onOpen={onOpen}
        onRename={() => setRenameOpen(true)}
        onDelete={() => void deleteWorkspace(workspace)}
      />
      <RenameWorkspaceDialog workspace={workspace} open={renameOpen} onOpenChange={setRenameOpen} />
    </ContextMenu>
  );
}
