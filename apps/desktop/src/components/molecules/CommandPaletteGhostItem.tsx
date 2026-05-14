import { Clock, Server } from "lucide-react";
import { cn } from "@/lib/utils";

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
  onActivate: () => void;
  onHover: () => void;
};

export function CommandPaletteGhostItem({ item, isActive, onActivate, onHover }: Props) {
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
      <Clock className="size-3 shrink-0 text-muted-foreground/40" />
      <span className="min-w-0 flex-1">
        <span
          className="block truncate font-mono text-sm font-medium"
          style={{ color: isActive ? "var(--amber)" : undefined }}
        >
          {item.name}
        </span>
        <span className="block truncate font-mono text-[10px] text-muted-foreground/40">
          {item.folder}
        </span>
      </span>
      {item.remoteHost && (
        <span title={item.remoteHost}>
          <Server className="size-3 shrink-0 text-muted-foreground/30" />
        </span>
      )}
    </button>
  );
}
