import { useState } from "react";
import { Check, X, Bookmark, BellOff } from "lucide-react";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IconButton } from "@/components/atoms/IconButton";
import { WorkspaceAvatar } from "@/components/atoms/WorkspaceAvatar";
import { StatusDot } from "@/components/atoms/StatusDot";
import { WorkspaceContextMenu } from "@/components/molecules/WorkspaceContextMenu";
import { RemoteHostIcon } from "@/components/atoms/RemoteHostIcon";
import { AGENTS } from "@/lib/agents";
import { workspaceSubtitle } from "@/lib/workspaceType";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { cn } from "@/lib/utils";
import { FLAGGED_COLOR } from "@/lib/flagColors";
import type { SessionStatus } from "@/lib/sessionStatus";

export type RowProps = {
  workspace: Workspace;
  active: boolean;
  sessionCount: number;
  status: SessionStatus;
  blockedCount?: number;
  hasFlagged?: boolean;
  hasExited?: boolean;
  hasUnread?: boolean;
  style?: React.CSSProperties;
  onOpen: () => void;
};

export function WorkspaceRow({ workspace, active, sessionCount, status, blockedCount = 0, hasFlagged, hasExited, hasUnread, style, onOpen }: RowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(workspace.name);
  const rename = useWorkspaces((s) => s.rename);
  const remove = useWorkspaces((s) => s.remove);

  function startEdit(e: React.MouseEvent) {
    e.stopPropagation();
    setDraft(workspace.name);
    setEditing(true);
  }

  async function commit() {
    const next = draft.trim();
    if (next && next !== workspace.name) await rename(workspace.id, next);
    setEditing(false);
  }

  function cancel() {
    setDraft(workspace.name);
    setEditing(false);
  }

  async function handleDelete(e: React.MouseEvent) {
    e.stopPropagation();
    await remove(workspace.id);
  }

  if (editing) {
    return (
      <li className="flex items-center gap-1 px-1 py-0.5">
        <Input
          autoFocus
          id="workspace-name-rename"
          aria-label="Workspace name"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit();
            if (e.key === "Escape") cancel();
          }}
          className="h-6 text-xs"
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton icon={Check} label="Save" size="md" onClick={() => void commit()} />
          </TooltipTrigger>
          <TooltipContent>Save</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton icon={X} label="Cancel" size="md" onClick={cancel} />
          </TooltipTrigger>
          <TooltipContent>Cancel</TooltipContent>
        </Tooltip>
      </li>
    );
  }

  return (
    <li className="animate-slide-up" style={style}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            onClick={onOpen}
            data-ws-btn
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const list = e.currentTarget.closest("ul");
              if (!list) return;
              const items = Array.from(list.querySelectorAll<HTMLButtonElement>("[data-ws-btn]"));
              const idx = items.indexOf(e.currentTarget);
              const next = e.key === "ArrowDown"
                ? items[(idx + 1) % items.length]
                : items[(idx - 1 + items.length) % items.length];
              next?.focus();
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-base transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              active
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
            )}
          >
            <WorkspaceAvatar name={workspace.name} status={status} />

            <div className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="flex items-center gap-1 truncate font-mono text-base">
                <span className="truncate">{workspace.name}</span>
              </span>
              <span className="truncate font-mono text-xs text-subtle-foreground">
                {workspaceSubtitle(
                  workspace.type,
                  AGENTS[workspace.agentId]?.label ?? workspace.agentId,
                  workspace.lastOpenedAt,
                  workspace.sessionCount,
                )}
              </span>
            </div>

            {workspace.remoteHost && (
              <RemoteHostIcon host={workspace.remoteHost} className="size-2.5 text-subtle-foreground" />
            )}

            {hasExited ? (
              <span className="inline-flex size-3 items-center justify-center rounded-full bg-destructive text-micro font-bold text-destructive-foreground leading-none select-none">×</span>
            ) : blockedCount > 0 ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={0}
                    className="rounded bg-signal-amber-glow px-1 font-mono text-micro font-semibold tabular-nums text-signal-amber pulse-running"
                  >
                    {blockedCount}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{`${blockedCount} session${blockedCount !== 1 ? "s" : ""} need you`}</TooltipContent>
              </Tooltip>
            ) : (status === "done" || hasUnread) ? (
              <StatusDot
                status="done"
                size="md"
                label={status === "done" ? "Session done" : "Unread messages"}
              />
            ) : null}

            {workspace.muted && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span tabIndex={0}>
                    <BellOff className="size-2.5 text-subtle-foreground" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>Notifications muted</TooltipContent>
              </Tooltip>
            )}

            {hasFlagged && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span tabIndex={0}>
                    <Bookmark className={`size-2.5 ${FLAGGED_COLOR}`} />
                  </span>
                </TooltipTrigger>
                <TooltipContent>Flagged for follow-up</TooltipContent>
              </Tooltip>
            )}

            {sessionCount > 1 && (
              <span
                className="rounded px-1 font-mono text-xs"
                style={{ background: "var(--primary-glow)", color: "var(--primary)" }}
              >
                {sessionCount}
              </span>
            )}
          </button>
        </ContextMenuTrigger>
        <WorkspaceContextMenu
          workspace={workspace}
          onRename={startEdit}
          onDelete={handleDelete}
        />
      </ContextMenu>
    </li>
  );
}
