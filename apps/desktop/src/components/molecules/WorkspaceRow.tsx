import { useState } from "react";
import { Check, X, Bookmark, BellOff } from "lucide-react";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WorkspaceAvatar } from "@/components/atoms/WorkspaceAvatar";
import { WorkspaceTypeIcon } from "@/components/atoms/WorkspaceTypeIcon";
import { WorkspaceContextMenu } from "@/components/molecules/WorkspaceContextMenu";
import { RemoteHostIcon } from "@/components/atoms/RemoteHostIcon";
import { HomeMachineIcon } from "@/components/atoms/HomeMachineIcon";
import { AGENTS } from "@/lib/agents";
import { workspaceSubtitle } from "@/lib/workspaceType";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { useMachine } from "@/store/machine";
import { useMachines } from "@/store/machines";
import { resolveHomeMachine } from "@/lib/workspaceMachine";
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
  const machineId = useMachine((s) => s.machineId);
  const machines = useMachines((s) => s.machines);
  const homeMachine =
    workspace.homeMachineId && workspace.homeMachineId !== machineId
      ? resolveHomeMachine(machines, workspace.homeMachineId)
      : undefined;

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
        <Button variant="ghost" size="icon-xs" onClick={() => void commit()} title="Save">
          <Check className="size-3" />
        </Button>
        <Button variant="ghost" size="icon-xs" onClick={cancel} title="Cancel">
          <X className="size-3" />
        </Button>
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
              "flex w-full items-center gap-2 border-l-2 px-3 py-2 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              active
                ? "border-l-primary bg-primary/5 text-foreground"
                : "border-l-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
            style={active ? { borderLeftColor: "var(--primary)" } : undefined}
          >
            <WorkspaceAvatar name={workspace.name} status={status} />

            <div className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-center gap-1 truncate font-mono text-[13px]">
                <WorkspaceTypeIcon type={workspace.type} className="size-2.5 shrink-0 text-muted-foreground/50" />
                <span className="truncate">{workspace.name}</span>
              </span>
              <span className="truncate font-mono text-[11px] text-muted-foreground/50">
                {workspaceSubtitle(
                  workspace.type,
                  AGENTS[workspace.agentId]?.label ?? workspace.agentId,
                  workspace.lastOpenedAt,
                  workspace.sessionCount,
                )}
              </span>
            </div>

            {workspace.remoteHost && (
              <RemoteHostIcon host={workspace.remoteHost} className="size-2.5 text-muted-foreground/40" />
            )}

            {homeMachine && (
              <HomeMachineIcon
                machineName={homeMachine.name}
                online={homeMachine.online}
                className="size-2.5 text-muted-foreground/40"
              />
            )}

            {hasExited ? (
              <span className="inline-flex size-3 items-center justify-center rounded-full bg-destructive/70 text-[8px] font-bold text-destructive-foreground leading-none select-none">×</span>
            ) : blockedCount > 0 ? (
              <span
                className="rounded bg-signal-amber-glow px-1 font-mono text-[9px] font-semibold tabular-nums text-signal-amber pulse-running"
                title={`${blockedCount} session${blockedCount !== 1 ? "s" : ""} need you`}
              >
                {blockedCount}
              </span>
            ) : (status === "done" || hasUnread) ? (
              <span className="size-2 rounded-full bg-sky-500/60 shrink-0" />
            ) : null}

            {workspace.muted && (
              <span title="Notifications muted">
                <BellOff className="size-2.5 text-muted-foreground/40" />
              </span>
            )}

            {hasFlagged && (
              <span title="Flagged for follow-up">
                <Bookmark className={`size-2.5 ${FLAGGED_COLOR}`} />
              </span>
            )}

            {sessionCount > 1 && (
              <span
                className="rounded px-1 font-mono text-[11px]"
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
