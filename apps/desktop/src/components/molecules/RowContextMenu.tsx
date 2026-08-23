import type { ComponentType } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";

type Action = {
  label: string;
  icon: ComponentType<{ className?: string }>;
  onClick: () => void;
};

type Props = {
  actions?: Action[];
  children: React.ReactNode;
};

// Shared by DiffFileListItem ("Open file") and FileExplorer's file rows
// (copy path, reveal, JetBrains, insert into terminal, show diff) — both wrap
// a row in a context menu listing whichever actions are available, else
// render the row plain.
export function RowContextMenu({ actions, children }: Props) {
  if (!actions || actions.length === 0) return <>{children}</>;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        {actions.map(({ label, icon: Icon, onClick }) => (
          <ContextMenuItem key={label} onClick={onClick}>
            <Icon className="size-3" />
            {label}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
