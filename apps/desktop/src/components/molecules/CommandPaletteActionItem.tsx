import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { highlightMatch } from "@/lib/highlightMatch";
import { TruncatedText } from "@/components/atoms/TruncatedText";

type ActionItem = {
  kind: "action";
  id: string;
  label: string;
  detail?: string;
  hint: string;
  icon: LucideIcon;
  onSelect: () => void;
};

type Props = {
  item: ActionItem;
  isActive: boolean;
  matchIndices: number[];
  onHover: () => void;
};

export function CommandPaletteActionItem({ item, isActive, matchIndices, onHover }: Props) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      tabIndex={-1}
      onClick={item.onSelect}
      onMouseEnter={onHover}
      className={cn(
        "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors",
        isActive ? "bg-muted/50" : "hover:bg-muted/20",
      )}
    >
      <Icon className="size-3 shrink-0 text-subtle-foreground" />
      <span
        className={cn("text-sm", item.detail ? "max-w-[60%] shrink-0 truncate" : "flex-1")}
        style={{ color: isActive ? "var(--primary)" : undefined }}
      >
        {highlightMatch(item.label, matchIndices)}
      </span>
      {item.detail && <TruncatedText value={item.detail} className="min-w-0 flex-1 text-xs text-muted-foreground" />}
      {item.hint && (
        <kbd className="shrink-0 rounded-md border border-border px-1.5 font-mono text-micro text-subtle-foreground">
          {item.hint}
        </kbd>
      )}
    </button>
  );
}
