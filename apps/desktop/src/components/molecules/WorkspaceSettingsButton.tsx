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
  // Navigates to the workspace before the menu's "Environment…" item reveals
  // its config panel — needed when this button sits on a row for a
  // workspace that isn't the one currently on screen (#334).
  onOpen?: () => void;
  extraActions?: WorkspaceMenuAction[];
};

export function WorkspaceSettingsButton({ workspace, icon, label, size = "lg", className, tooltip, onOpen, extraActions }: Props) {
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
        onOpen={onOpen}
        extraActions={extraActions}
        onRename={() => setRenameOpen(true)}
        onDelete={() => void deleteWorkspace(workspace)}
      />
      <RenameWorkspaceDialog workspace={workspace} open={renameOpen} onOpenChange={setRenameOpen} />
    </DropdownMenu>
  );
}
