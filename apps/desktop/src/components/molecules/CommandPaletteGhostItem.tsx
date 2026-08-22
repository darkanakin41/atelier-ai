import { Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { highlightMatch } from "@/lib/highlightMatch";
import { RemoteHostIcon } from "@/components/atoms/RemoteHostIcon";

type GhostItem = {
  kind: "ghost";
  id: string;
  name: string;
  folder: string;
  remoteHost?: string;
  agentId: string;
};

type Props = {
  item: GhostItem;
  isActive: boolean;
  matchIndices: number[];
  onActivate: () => void;
  onHover: () => void;
};

export function CommandPaletteGhostItem({ item, isActive, matchIndices, onActivate, onHover }: Props) {
  return (
    <button
      type="button"
      onClick={onActivate}
      onMouseEnter={onHover}
      className={cn(
        "flex w-full items-center gap-3 px-4 py-2.5 text-left opacity-60 transition-colors",
        isActive ? "bg-muted/50 opacity-100" : "hover:bg-muted/20 hover:opacity-80",
      )}
    >
      <Clock className="size-3 shrink-0 text-subtle-foreground" />
      <span className="min-w-0 flex-1">
        <span
          className="block truncate font-mono text-sm font-medium"
          style={{ color: isActive ? "var(--primary)" : undefined }}
        >
          {highlightMatch(item.name, matchIndices)}
        </span>
        <span className="block truncate font-mono text-micro text-muted-foreground">
          {item.folder}
        </span>
      </span>
      {item.remoteHost && <RemoteHostIcon host={item.remoteHost} />}
    </button>
  );
}
