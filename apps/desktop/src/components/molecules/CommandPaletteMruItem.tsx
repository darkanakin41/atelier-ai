import { sessionKindIcon, sessionKindLabel } from "@/lib/sessionKindIcon";
import { formatRelativeTime } from "@/lib/time";
import { StatusDot } from "@/components/atoms/StatusDot";
import { highlightMatch } from "@/lib/highlightMatch";
import type { Session } from "@/lib/workspaceTypes";
import type { SessionStatus } from "@/lib/sessionStatus";
import { cn } from "@/lib/utils";
import { TruncatedText } from "@/components/atoms/TruncatedText";

export type MruItem = {
  kind: "mru";
  id: string;
  workspaceId: string;
  sessionId: string;
  workspaceName: string;
  sessionKind: Session["kind"];
  sessionName?: string;
  // Undefined when the session's pane can no longer be found (background
  // workspace, closed session) — only the denormalized MRU snapshot exists,
  // so there's no live status to show or search.
  status?: SessionStatus;
  timestamp: number;
};

type Props = {
  item: MruItem;
  isActive: boolean;
  matchIndices: number[];
  onActivate: () => void;
  onHover: () => void;
};

export function CommandPaletteMruItem({ item, isActive, matchIndices, onActivate, onHover }: Props) {
  const Icon = sessionKindIcon(item.sessionKind);
  const sessionName = item.sessionName ?? sessionKindLabel(item.sessionKind);
  return (
    <button
      type="button"
      tabIndex={-1}
      onClick={onActivate}
      onMouseEnter={onHover}
      className={cn(
        "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors",
        isActive ? "bg-muted/50" : "hover:bg-muted/20",
      )}
    >
      {item.status && <StatusDot status={item.status} />}
      <Icon className="size-3 shrink-0 text-subtle-foreground" />
      <span className="min-w-0 flex-1">
        <span
          title={sessionName}
          className="block truncate text-sm font-medium"
          style={{ color: isActive ? "var(--primary)" : undefined }}
        >
          {highlightMatch(sessionName, matchIndices)}
        </span>
        <TruncatedText value={item.workspaceName} className="block font-mono text-xs text-muted-foreground" />
      </span>
      <span className="shrink-0 font-mono text-xs text-subtle-foreground">
        {formatRelativeTime(item.timestamp)}
      </span>
    </button>
  );
}
