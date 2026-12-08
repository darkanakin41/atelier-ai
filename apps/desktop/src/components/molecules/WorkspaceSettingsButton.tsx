import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IconButton } from "@/components/atoms/IconButton";
import { WorkspaceContextMenu, type WorkspaceMenuAction } from "@/components/molecules/WorkspaceContextMenu";
import { RenameWorkspaceDialog } from "@/components/organisms/RenameWorkspaceDialog";
import { useDeleteWorkspace } from "@/lib/useDeleteWorkspace";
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
  extraActions?: WorkspaceMenuAction[];
};

export function WorkspaceSettingsButton({ workspace, icon, label, size = "lg", className, tooltip, extraActions }: Props) {
  const [renameOpen, setRenameOpen] = useState(false);
  const deleteWorkspace = useDeleteWorkspace();
  const trigger = (
    <DropdownMenuTrigger asChild>
      <IconButton icon={icon} label={label} size={size} className={className} />
    </DropdownMenuTrigger>
  );

  return (
    <DropdownMenu>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent>{tooltip}</TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}
      <WorkspaceContextMenu
        kind="dropdown"
        workspace={workspace}
        extraActions={extraActions}
        onRename={() => setRenameOpen(true)}
        onDelete={() => void deleteWorkspace(workspace)}
      />
      <RenameWorkspaceDialog workspace={workspace} open={renameOpen} onOpenChange={setRenameOpen} />
    </DropdownMenu>
  );
}
