import { Pin, X } from "lucide-react";
import { IconButton } from "@/components/atoms/IconButton";
import { StatusDot } from "@/components/atoms/StatusDot";
import { RemoteHostIcon } from "@/components/atoms/RemoteHostIcon";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { workspaceFolderLabel } from "@/lib/workspaceType";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { staggerDelayStyle } from "@/lib/staggerDelayStyle";
import type { WorkspaceSnapshot } from "@/store/workspaces";

type Props = {
  snapshot: WorkspaceSnapshot;
  exists: boolean;
  running: boolean;
  pinned?: boolean;
  index: number;
  onOpen: () => void;
  onDismiss: () => void;
};

export function RecentCard({ snapshot, exists, running, pinned, index, onOpen, onDismiss }: Props) {
  const reducedMotion = useReducedMotion();
  const folderLabel = workspaceFolderLabel(snapshot.type, snapshot.folder);
  return (
    <li
      className="animate-slide-up"
      style={staggerDelayStyle(index, 35, reducedMotion)}
    >
      <div
        className={cn(
          "group relative flex w-full flex-col border-l-2 transition-colors",
          "hover:bg-surface-1",
          running
            ? "border-l-transparent hover:border-l-current"
            : "border-l-transparent",
          !exists && "opacity-50",
        )}
        style={running ? { borderLeftColor: "var(--pulse)" } : undefined}
      >
        <button
          type="button"
          onClick={onOpen}
          className="flex w-full flex-col px-4 py-2.5 text-left"
        >
          <div className="flex items-center gap-2">
            <StatusDot status={running ? "working" : exists ? "idle" : "exited"} />
            <span className={cn(
              "flex items-center gap-1 flex-1 truncate font-mono text-xs font-medium",
              !exists && "line-through decoration-subtle-foreground",
            )}>
              <TruncatedText value={snapshot.name} />
            </span>
            {snapshot.remoteHost && (
              <RemoteHostIcon host={snapshot.remoteHost} className="size-2.5 text-subtle-foreground" />
            )}
            {pinned && (
              <Pin className="size-2.5 shrink-0" style={{ color: "var(--primary)" }} />
            )}
          </div>
          <TruncatedText value={folderLabel} className="mt-0.5 pl-3.5 font-mono text-xs text-subtle-foreground" />
        </button>
        <IconButton
          icon={X}
          label={`Remove ${snapshot.name} from recent history`}
          size="sm"
          onClick={onDismiss}
          className="absolute top-1 right-1 hidden group-hover:inline-flex group-focus-within:inline-flex"
        />
      </div>
    </li>
  );
}
