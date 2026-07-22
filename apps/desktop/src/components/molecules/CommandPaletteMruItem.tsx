import { sessionKindIcon, sessionKindLabel } from "@/lib/sessionKindIcon";
import { formatRelativeTime } from "@/lib/time";
import type { Session } from "@/lib/workspaceTypes";
import { cn } from "@/lib/utils";

export type MruItem = {
  kind: "mru";
  id: string;
  workspaceId: string;
  sessionId: string;
  workspaceName: string;
  sessionKind: Session["kind"];
  sessionName?: string;
  timestamp: number;
};

type Props = {
  item: MruItem;
  isActive: boolean;
  onActivate: () => void;
  onHover: () => void;
};

export function CommandPaletteMruItem({ item, isActive, onActivate, onHover }: Props) {
  const Icon = sessionKindIcon(item.sessionKind);
  return (
    <button
      type="button"
      onClick={onActivate}
      onMouseEnter={onHover}
      className={cn(
        "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors",
        isActive ? "bg-muted/50" : "hover:bg-muted/20",
      )}
    >
      <Icon className="size-3 shrink-0 text-muted-foreground/40" />
      <span className="min-w-0 flex-1">
        <span
          className="block truncate font-mono text-sm font-medium"
          style={{ color: isActive ? "var(--primary)" : undefined }}
        >
          {item.sessionName ?? sessionKindLabel(item.sessionKind)}
        </span>
        <span className="block truncate font-mono text-[10px] text-muted-foreground/40">
          {item.workspaceName}
        </span>
      </span>
      <span className="shrink-0 font-mono text-[10px] text-muted-foreground/30">
        {formatRelativeTime(item.timestamp)}
      </span>
    </button>
  );
}
