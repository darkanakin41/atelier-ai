import { FileSearch } from "lucide-react";
import { cn } from "@/lib/utils";
import { highlightMatch } from "@/lib/highlightMatch";

export type OutputItem = {
  kind: "output";
  id: string;
  sessionId: string;
  workspaceId: string;
  workspaceName: string;
  snippet: string;
};

type Props = {
  item: OutputItem;
  isActive: boolean;
  query: string;
  onActivate: () => void;
  onHover: () => void;
};

export function CommandPaletteOutputItem({ item, isActive, query, onActivate, onHover }: Props) {
  return (
    <button
      type="button"
      onClick={onActivate}
      onMouseEnter={onHover}
      className={cn(
        "flex w-full items-start gap-3 px-4 py-2.5 text-left transition-colors",
        isActive ? "bg-muted/50" : "hover:bg-muted/20",
      )}
    >
      <FileSearch className="mt-0.5 size-3 shrink-0 text-muted-foreground/40" />
      <span className="min-w-0 flex-1">
        <span
          className="block truncate font-mono text-sm font-medium"
          style={{ color: isActive ? "var(--primary)" : undefined }}
        >
          {item.workspaceName}
        </span>
        <span className="block truncate font-mono text-[10px] text-muted-foreground/50">
          {highlightMatch(item.snippet, query)}
        </span>
      </span>
    </button>
  );
}
