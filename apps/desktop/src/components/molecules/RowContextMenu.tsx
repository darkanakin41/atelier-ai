import type { ComponentType } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuShortcut, ContextMenuTrigger } from "@/components/ui/context-menu";

type Action = {
  label: string;
  icon: ComponentType<{ className?: string }>;
  onClick: () => void;
  disabled?: boolean;
  shortcut?: string;
};

type Props = {
  actions?: Action[];
  children: React.ReactNode;
  onCloseAutoFocus?: (e: Event) => void;
};

// Shared by DiffFileListItem ("Open file") and FileExplorer's file rows
// (copy path, reveal, JetBrains, insert into terminal, show diff) — both wrap
// a row in a context menu listing whichever actions are available, else
// render the row plain.
export function RowContextMenu({ actions, children, onCloseAutoFocus }: Props) {
  if (!actions || actions.length === 0) return <>{children}</>;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={onCloseAutoFocus}>
        {actions.map(({ label, icon: Icon, onClick, disabled, shortcut }) => (
          <ContextMenuItem key={label} onSelect={onClick} disabled={disabled}>
            <Icon className="size-3" />
            {label}
            {shortcut && <ContextMenuShortcut>{shortcut}</ContextMenuShortcut>}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
