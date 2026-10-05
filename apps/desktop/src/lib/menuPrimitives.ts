import type { ComponentType, MouseEvent, ReactNode } from "react";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";

type ContainerProps = { children?: ReactNode; className?: string };

type ItemProps = ContainerProps & {
  onClick?: (e: MouseEvent<HTMLDivElement>) => void;
  onSelect?: (e: Event) => void;
  disabled?: boolean;
  title?: string;
  variant?: "default" | "destructive";
};

export type MenuItemComponent = ComponentType<ItemProps>;

export type MenuPrimitives = {
  Content: ComponentType<ContainerProps>;
  Item: MenuItemComponent;
  Separator: ComponentType<{ className?: string }>;
  Sub: ComponentType<{ children?: ReactNode }>;
  SubTrigger: ComponentType<ContainerProps>;
  SubContent: ComponentType<ContainerProps>;
};

export type MenuKind = "context" | "dropdown";

// Radix's ContextMenu and DropdownMenu items only work under their own root,
// so a menu whose items are shown both on right-click and from a button picks
// the matching set here instead of duplicating its item list.
export const MENU_PRIMITIVES: Record<MenuKind, MenuPrimitives> = {
  context: {
    Content: ContextMenuContent,
    Item: ContextMenuItem,
    Separator: ContextMenuSeparator,
    Sub: ContextMenuSub,
    SubTrigger: ContextMenuSubTrigger,
    SubContent: ContextMenuSubContent,
  },
  dropdown: {
    Content: DropdownMenuContent,
    Item: DropdownMenuItem,
    Separator: DropdownMenuSeparator,
    Sub: DropdownMenuSub,
    SubTrigger: DropdownMenuSubTrigger,
    SubContent: DropdownMenuSubContent,
  },
};
