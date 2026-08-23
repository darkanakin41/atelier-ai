import type { LucideIcon } from "lucide-react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";

type Action = {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
};

type Props = {
  action?: Action;
  children: React.ReactNode;
};

// Shared by DiffFileListItem ("Open file") and FileExplorer's file rows
// ("Show diff") — both wrap a row in a context menu with exactly one action,
// only when that action is available, else render the row plain.
export function RowContextMenu({ action, children }: Props) {
  if (!action) return <>{children}</>;

  const Icon = action.icon;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onClick={action.onClick}>
          <Icon className="size-3" />
          {action.label}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
