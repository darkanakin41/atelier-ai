import { Pin } from "lucide-react";
import { StatusDot } from "@/components/atoms/StatusDot";
import { WorkspaceTypeIcon } from "@/components/atoms/WorkspaceTypeIcon";
import { RemoteHostIcon } from "@/components/atoms/RemoteHostIcon";
import { workspaceFolderLabel } from "@/lib/workspaceType";
import { cn } from "@/lib/utils";
import type { WorkspaceSnapshot } from "@/store/workspaces";

type Props = {
  snapshot: WorkspaceSnapshot;
  exists: boolean;
  running: boolean;
  pinned?: boolean;
  index: number;
  onOpen: () => void;
};

export function RecentCard({ snapshot, exists, running, pinned, index, onOpen }: Props) {
  return (
    <li
      className="animate-slide-up"
      style={{ animationDelay: `${index * 35}ms` }}
    >
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "group relative flex w-full flex-col border-l-2 px-4 py-2.5 text-left transition-colors",
          "hover:bg-muted/40",
          running
            ? "border-l-transparent hover:border-l-current"
            : "border-l-transparent",
          !exists && "opacity-50",
        )}
        style={running ? { borderLeftColor: "var(--pulse)" } : undefined}
      >
        <div className="flex items-center gap-2">
          <StatusDot status={running ? "working" : exists ? "idle" : "exited"} />
          <span className={cn(
            "flex items-center gap-1 flex-1 truncate font-mono text-xs font-medium",
            !exists && "line-through decoration-muted-foreground/40",
          )}>
            <WorkspaceTypeIcon type={snapshot.type} className="size-2.5 shrink-0 text-muted-foreground/50" />
            <span className="truncate">{snapshot.name}</span>
          </span>
          {snapshot.remoteHost && (
            <RemoteHostIcon host={snapshot.remoteHost} className="size-2.5 text-muted-foreground/35" />
          )}
          {pinned && (
            <Pin className="size-2.5 shrink-0" style={{ color: "var(--amber)" }} />
          )}
        </div>
        <span className="mt-0.5 truncate pl-3.5 font-mono text-[10px] text-muted-foreground/40">
          {workspaceFolderLabel(snapshot.type, snapshot.folder)}
        </span>
      </button>
    </li>
  );
}
