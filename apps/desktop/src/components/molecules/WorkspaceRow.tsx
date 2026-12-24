import { useEffect, useRef, useState } from "react";
import { Check, X, Bookmark, BellOff } from "lucide-react";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IconButton } from "@/components/atoms/IconButton";
import { WorkspaceAvatar } from "@/components/atoms/WorkspaceAvatar";
import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { WorkspaceContextMenu } from "@/components/molecules/WorkspaceContextMenu";
import { RemoteHostIcon } from "@/components/atoms/RemoteHostIcon";
import { agentLabel } from "@/lib/agents";
import { workspaceSubtitle } from "@/lib/workspaceType";
import type { Workspace } from "@/store/workspaces";
import { onFormEscape } from "@/lib/onFormEscape";
import { cn } from "@/lib/utils";
import { FLAGGED_COLOR } from "@/lib/flagColors";
import { blockedSessionLabel } from "@/lib/blockedSessionLabel";
import { BLOCKED_BADGE_CLASSES } from "@/lib/blockedBadgeClasses";
import type { SessionStatus } from "@/lib/sessionStatus";
import { useDeleteWorkspace } from "@/lib/useDeleteWorkspace";
import { useRenameWorkspace } from "@/lib/useRenameWorkspace";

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
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameWorkspace = useRenameWorkspace();
  const deleteWorkspace = useDeleteWorkspace();

  useEffect(() => {
    if (editing) renameInputRef.current?.focus();
  }, [editing]);

  function startEdit(e: React.MouseEvent) {
    e.stopPropagation();
    setDraft(workspace.name);
    setEditing(true);
  }

  async function commit() {
    await renameWorkspace(workspace, draft);
    setEditing(false);
  }

  function cancel() {
    setDraft(workspace.name);
    setEditing(false);
  }

  function handleDelete(e: React.MouseEvent) {
    e.stopPropagation();
    void deleteWorkspace(workspace);
  }

  if (editing) {
    return (
      <li className="flex items-center gap-1 px-1 py-0.5">
        <Input
          ref={renameInputRef}
          id="workspace-name-rename"
          aria-label="Workspace name"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit();
            onFormEscape(cancel)(e);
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

  const subtitle = workspaceSubtitle(
    workspace.type,
    agentLabel(workspace.agentId),
    workspace.lastOpenedAt,
    workspace.sessionCount,
  );

  const blockedLabel = blockedSessionLabel(blockedCount);

  return (
    <li className="animate-slide-up" style={style}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            onClick={onOpen}
            data-ws-btn
            data-workspace-name={workspace.name}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-base transition-colors focus-ring",
              active
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
            )}
          >
            <WorkspaceAvatar name={workspace.name} status={status} />

            <div className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="flex items-center gap-1 truncate text-base">
                <TruncatedText value={workspace.name} />
              </span>
              <TruncatedText value={subtitle} className="font-mono text-xs text-subtle-foreground" />
            </div>

            {workspace.remoteHost && (
              <RemoteHostIcon host={workspace.remoteHost} className="size-2.5 text-subtle-foreground" />
            )}

            {blockedCount > 0 ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span data-badge="blocked" role="img" aria-label={blockedLabel} className={cn(BLOCKED_BADGE_CLASSES, "inline-flex items-center gap-1.5")}>
                    <StatusDot status="blocked" />
                    {blockedCount}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{blockedLabel}</TooltipContent>
              </Tooltip>
            ) : hasExited ? (
              <span data-badge="exited" role="img" aria-label="All sessions exited" title="All sessions exited" className="inline-flex size-3 items-center justify-center rounded-full bg-destructive text-xs font-bold text-destructive-foreground leading-none select-none">×</span>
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
                  <span>
                    <BellOff className="size-2.5 text-subtle-foreground" role="img" aria-label="Notifications muted" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>Notifications muted</TooltipContent>
              </Tooltip>
            )}

            {hasFlagged && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Bookmark className={`size-2.5 ${FLAGGED_COLOR}`} role="img" aria-label="Flagged for follow-up" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>Flagged for follow-up</TooltipContent>
              </Tooltip>
            )}

            {sessionCount > 1 && (
              <span
                className="rounded-md px-1 font-mono text-xs"
                style={{ background: "var(--primary-glow)", color: "var(--foreground)" }}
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
