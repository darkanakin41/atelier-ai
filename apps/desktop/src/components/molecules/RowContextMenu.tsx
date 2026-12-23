import type { ComponentType } from "react";
import { useOverlayOpen } from "@/lib/useOverlayOpen";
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
  /** False closes the menu, for a row that is mounted but out of view. */
  shown?: boolean;
};

// Shared by DiffFileListItem ("Open file") and FileExplorer's file rows
// (copy path, reveal, insert into terminal, show diff) — both wrap
// a row in a context menu listing whichever actions are available, else
// render the row plain.
export function RowContextMenu({ actions, children, onCloseAutoFocus, shown = true }: Props) {
  const [open, setOpen] = useOverlayOpen(shown);
  if (!actions || actions.length === 0) return <>{children}</>;

  return (
    <ContextMenu open={open} onOpenChange={setOpen}>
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
