import { StatusDot } from "@/components/atoms/StatusDot";
import { RemoteHostIcon } from "@/components/atoms/RemoteHostIcon";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { workspaceFolderLabel } from "@/lib/workspaceType";
import { highlightMatch } from "@/lib/highlightMatch";
import type { SessionStatus } from "@/lib/sessionStatus";
import { cn } from "@/lib/utils";

export type WorkspaceItem = {
  kind: "workspace";
  id: string;
  type: "workbench" | "board";
  name: string;
  folder: string;
  remoteHost?: string;
  status: SessionStatus;
};

type Props = {
  item: WorkspaceItem;
  isActive: boolean;
  matchIndices: number[];
  onActivate: () => void;
  onHover: () => void;
};

export function CommandPaletteWorkspaceItem({ item, isActive, matchIndices, onActivate, onHover }: Props) {
  const folderLabel = workspaceFolderLabel(item.type, item.folder);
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
      <StatusDot status={item.status} />
      <span className="min-w-0 flex-1">
        <span
          title={item.name}
          className="flex items-center gap-1 truncate text-sm font-medium"
          style={{ color: isActive ? "var(--primary)" : undefined }}
        >
          <span className="truncate">{highlightMatch(item.name, matchIndices)}</span>
        </span>
        <TruncatedText value={folderLabel} className="block font-mono text-xs text-muted-foreground" />
      </span>
      {item.remoteHost && <RemoteHostIcon host={item.remoteHost} />}
    </button>
  );
}
