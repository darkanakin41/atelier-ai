import { StatusDot } from "@/components/atoms/StatusDot";
import { RemoteHostIcon } from "@/components/atoms/RemoteHostIcon";
import { workspaceFolderLabel } from "@/lib/workspaceType";
import { highlightMatch } from "@/lib/highlightMatch";
import { cn } from "@/lib/utils";

export type WorkspaceItem = {
  kind: "workspace";
  id: string;
  type: "workbench" | "board";
  name: string;
  folder: string;
  remoteHost?: string;
  running: boolean;
};

type Props = {
  item: WorkspaceItem;
  isActive: boolean;
  matchIndices: number[];
  onActivate: () => void;
  onHover: () => void;
};

export function CommandPaletteWorkspaceItem({ item, isActive, matchIndices, onActivate, onHover }: Props) {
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
      <StatusDot status={item.running ? "working" : "idle"} />
      <span className="min-w-0 flex-1">
        <span
          className="flex items-center gap-1 truncate font-mono text-sm font-medium"
          style={{ color: isActive ? "var(--primary)" : undefined }}
        >
          <span className="truncate">{highlightMatch(item.name, matchIndices)}</span>
        </span>
        <span className="block truncate font-mono text-micro text-muted-foreground">
          {workspaceFolderLabel(item.type, item.folder)}
        </span>
      </span>
      {item.remoteHost && <RemoteHostIcon host={item.remoteHost} />}
    </button>
  );
}
