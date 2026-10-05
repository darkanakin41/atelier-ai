// Shared by ui/context-menu and ui/dropdown-menu so both menus render items
// identically. Only the Radix CSS variable names (origin / available height)
// differ between the two, so those stay in each primitive's own file.

export const MENU_PANEL_CLASS =
  "rounded-lg bg-popover p-1 text-popover-foreground shadow-[var(--elevation-2)] duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95";

export const MENU_CONTENT_CLASS = "z-50 min-w-36 overflow-x-hidden overflow-y-auto ring-1 ring-foreground/10";

export const MENU_SUB_CONTENT_CLASS = "z-50 min-w-32 overflow-hidden";

export const MENU_ITEM_CLASS =
  "group/menu-item relative flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-inset:pl-7 data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 focus:*:[svg]:text-accent-foreground data-[variant=destructive]:*:[svg]:text-destructive";

export const MENU_SUB_TRIGGER_CLASS =
  "flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-inset:pl-7 data-open:bg-accent data-open:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

export const MENU_CHECKABLE_ITEM_CLASS =
  "relative flex cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-inset:pl-7 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

export const MENU_LABEL_CLASS = "px-1.5 py-1 text-xs font-medium text-muted-foreground data-inset:pl-7";

export const MENU_SEPARATOR_CLASS = "-mx-1 my-1 h-px bg-border";

export const MENU_SHORTCUT_CLASS =
  "ml-auto text-xs tracking-widest text-muted-foreground group-focus/menu-item:text-accent-foreground";
