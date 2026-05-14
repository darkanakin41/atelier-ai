import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

type ActionItem = {
  kind: "action";
  id: string;
  label: string;
  hint: string;
  onSelect: () => void;
};

type Props = {
  item: ActionItem;
  isActive: boolean;
  onHover: () => void;
};

export function CommandPaletteActionItem({ item, isActive, onHover }: Props) {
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
      <Plus className="size-3 shrink-0 text-muted-foreground/40" />
      <span
        className="flex-1 font-mono text-sm"
        style={{ color: isActive ? "var(--amber)" : undefined }}
      >
        {item.label}
      </span>
      <kbd className="rounded border border-border px-1.5 font-mono text-[9px] text-muted-foreground/30">
        {item.hint}
      </kbd>
    </button>
  );
}
