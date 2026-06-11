import { useState } from "react";
import { Plus, PanelLeftClose, PanelLeftOpen, Search, Settings } from "lucide-react";
import {
  ContextMenu,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Button } from "@/components/ui/button";
import { WorkspaceAvatar } from "@/components/atoms/WorkspaceAvatar";
import { WorkspaceTypeIcon } from "@/components/atoms/WorkspaceTypeIcon";
import { EmptyState } from "@/components/atoms/EmptyState";
import { ImportWorkspaceButton } from "@/components/atoms/ImportWorkspaceButton";
import { WorkspaceRow } from "@/components/molecules/WorkspaceRow";
import { WorkspaceContextMenu } from "@/components/molecules/WorkspaceContextMenu";
import { BackendStatus } from "@/components/molecules/BackendStatus";
import { cn } from "@/lib/utils";
import { useWorkspaces } from "@/store/workspaces";
import { aggregateStatus } from "@/lib/sessionStatus";
import { collectLeaves } from "@/lib/paneTree";

type SidebarProps = {
  onNewWorkspace: () => void;
  width: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenSettings: () => void;
};

export function Sidebar({ onNewWorkspace, width, collapsed, onToggleCollapse, onOpenSettings }: SidebarProps) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const openWorkspace = useWorkspaces((s) => s.open);
  const [filter, setFilter] = useState("");

  const sortedWorkspaces = [...workspaces].sort(
    (a, b) => (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt),
  );
  const q = filter.toLowerCase();
  const visibleWorkspaces = q
    ? sortedWorkspaces.filter((ws) => ws.name.toLowerCase().includes(q))
    : sortedWorkspaces;

  if (collapsed) {
    return (
      <aside
        className="flex h-full shrink-0 flex-col items-center gap-1 bg-card py-2"
        style={{ width }}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Expand sidebar"
          className="rounded p-1.5 text-muted-foreground/50 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <PanelLeftOpen className="size-3.5" />
        </button>

        <div className="w-6 h-px bg-border my-0.5" />

        <button
          type="button"
          onClick={onNewWorkspace}
          title="New workspace (Ctrl+Shift+N)"
          className="rounded p-1.5 text-muted-foreground/50 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Plus className="size-3.5" />
        </button>

        {sortedWorkspaces.map((ws) => {
          const status = aggregateStatus(collectLeaves(layouts[ws.id]?.root ?? null).map((l) => l.session));
          const active = ws.id === activeId;
          return (
            <ContextMenu key={ws.id}>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  onClick={() => openWorkspace(ws.id)}
                  title={ws.type === "board" ? `${ws.name} (Board)` : ws.name}
                  className={cn(
                    "rounded p-1 transition-colors",
                    active ? "bg-amber/10" : "hover:bg-muted/60",
                  )}
                >
                  {/* boards have no PTY sessions so the avatar's status signal is irrelevant; icon replaces it */}
                  {ws.type === "board"
                    ? <WorkspaceTypeIcon type={ws.type} className={cn("size-4", active ? "text-foreground" : "text-muted-foreground/60")} />
                    : <WorkspaceAvatar name={ws.name} status={status} />}
                </button>
              </ContextMenuTrigger>
              <WorkspaceContextMenu workspace={ws} />
            </ContextMenu>
          );
        })}

        <div className="mt-auto flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            className="rounded p-1.5 text-muted-foreground/50 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Settings className="size-3.5" />
          </button>
          <BackendStatus collapsed onOpenSettings={onOpenSettings} />
        </div>
      </aside>
    );
  }

  return (
    <aside className="flex h-full shrink-0 flex-col bg-card" style={{ width }}>
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <span className="flex items-center gap-2">
          <span
            className="font-mono text-[11px] font-semibold tracking-[0.3em] uppercase"
            style={{ color: "var(--amber)" }}
          >
            ATELIER
          </span>
          {import.meta.env.DEV && (
            <span
              className="rounded px-1 font-mono text-[8px] font-semibold tracking-[0.15em] uppercase"
              style={{ background: "var(--amber-glow)", color: "var(--amber)" }}
            >
              DEV
            </span>
          )}
        </span>
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon-xs" onClick={onNewWorkspace} title="New workspace (Ctrl+Shift+N)">
            <Plus className="size-3" />
          </Button>
          <ImportWorkspaceButton />
          <Button variant="ghost" size="icon-xs" onClick={onToggleCollapse} title="Collapse sidebar">
            <PanelLeftClose className="size-3" />
          </Button>
        </div>
      </div>

      <div className="mx-3 h-px bg-border" />

      <div className="px-4 pt-3 pb-1">
        <span className="text-[9px] font-medium tracking-[0.2em] text-muted-foreground/50 uppercase">
          Workspaces
        </span>
      </div>

      {workspaces.length > 3 && (
        <div className="px-3 pb-1">
          <div className="flex items-center gap-1.5 rounded border border-border bg-muted/20 px-2 py-1">
            <Search className="size-2.5 shrink-0 text-muted-foreground/30" />
            <input
              id="workspace-filter"
              aria-label="Filter workspaces"
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter…"
              className="min-w-0 flex-1 bg-transparent font-mono text-[10px] text-foreground outline-none placeholder:text-muted-foreground/30"
            />
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {workspaces.length === 0 ? (
          <EmptyState title="No workspaces yet." />
        ) : visibleWorkspaces.length === 0 ? (
          <EmptyState title="No matches." />
        ) : (
          <ul className="flex flex-col">
            {visibleWorkspaces.map((ws, i) => {
              const sessions = collectLeaves(layouts[ws.id]?.root ?? null).map((l) => l.session);
              const status = aggregateStatus(sessions);
              const hasFlagged = sessions.some((s) => s.flagged);
              const hasExited = sessions.some((s) => s.status === "exited");
              const hasUnread = sessions.some((s) => s.unread);
              return (
                <WorkspaceRow
                  key={ws.id}
                  workspace={ws}
                  active={ws.id === activeId}
                  sessionCount={sessions.length}
                  status={status}
                  hasFlagged={hasFlagged}
                  hasExited={hasExited}
                  hasUnread={hasUnread}
                  style={{ animationDelay: `${i * 30}ms` }}
                  onOpen={() => openWorkspace(ws.id)}
                />
              );
            })}
          </ul>
        )}
      </div>

      <div className="mx-3 h-px bg-border" />

      <div className="flex flex-col gap-0.5 px-3 py-2">
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex items-center gap-2 rounded px-2 py-1.5 text-muted-foreground/60 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Settings className="size-3.5" />
          <span className="font-mono text-[10px] tracking-wider">Settings</span>
        </button>
        <BackendStatus collapsed={false} onOpenSettings={onOpenSettings} />
      </div>
    </aside>
  );
}
