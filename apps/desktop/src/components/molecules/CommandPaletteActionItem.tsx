import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { highlightMatch } from "@/lib/highlightMatch";

type ActionItem = {
  kind: "action";
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  onSelect: () => void;
};

type Props = {
  item: ActionItem;
  isActive: boolean;
  query: string;
  onHover: () => void;
};

export function CommandPaletteActionItem({ item, isActive, query, onHover }: Props) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      onClick={item.onSelect}
      onMouseEnter={onHover}
      className={cn(
        "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors",
        isActive ? "bg-muted/50" : "hover:bg-muted/20",
      )}
    >
      <Icon className="size-3 shrink-0 text-muted-foreground/40" />
      <span
        className="flex-1 font-mono text-sm"
        style={{ color: isActive ? "var(--primary)" : undefined }}
      >
        {highlightMatch(item.label, query)}
      </span>
      <kbd className="rounded border border-border px-1.5 font-mono text-[9px] text-muted-foreground/30">
        {item.hint}
      </kbd>
    </button>
  );
}
