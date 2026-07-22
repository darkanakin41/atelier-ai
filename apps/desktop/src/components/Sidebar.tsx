import { useMemo, useState } from "react";
import { Plus, PanelLeftClose, PanelLeftOpen, Search, Settings, Tag } from "lucide-react";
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
import { cn } from "@/lib/utils";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { aggregateStatus, countByStatus, type SessionStatus } from "@/lib/sessionStatus";
import { collectLeaves } from "@/lib/paneTree";
import { sortWorkspaces, attentionSummary } from "@/lib/workspaceSort";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";

type SidebarProps = {
  onNewWorkspace: () => void;
  width: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenSettings: (tab?: string) => void;
};

function VersionNavButton({ version, expanded, onClick }: { version: string; expanded: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={expanded ? "What's new" : `Version ${version} — What's new`}
      aria-label={expanded ? undefined : `Version ${version} — What's new`}
      className={
        expanded
          ? "flex items-center gap-2 rounded px-2 py-1.5 text-muted-foreground/30 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          : "rounded p-1.5 text-muted-foreground/30 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      }
    >
      <Tag className="size-3.5" />
      {expanded && <span className="font-mono text-[10px] tracking-wider">v{version}</span>}
    </button>
  );
}

export function Sidebar({ onNewWorkspace, width, collapsed, onToggleCollapse, onOpenSettings }: SidebarProps) {
  const currentVersion = CHANGELOG_ENTRIES[0]?.version;
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const openWorkspace = useWorkspaces((s) => s.open);
  const [filter, setFilter] = useState("");

  // Recomputed only when workspaces/layouts actually change — otherwise every
  // unrelated re-render (e.g. typing in the filter box) would re-walk every
  // workspace's pane tree and re-sort the whole list for no reason.
  const sessionsById = useMemo(
    () =>
      new Map(
        workspaces.map((ws) => [ws.id, collectLeaves(layouts[ws.id]?.root ?? null).map((l) => l.session)]),
      ),
    [workspaces, layouts],
  );
  const statusOf = (ws: Workspace): SessionStatus => aggregateStatus(sessionsById.get(ws.id) ?? []);
  const blockedCountOf = (ws: Workspace): number => countByStatus(sessionsById.get(ws.id) ?? [], "blocked");

  const sortedWorkspaces = useMemo(() => sortWorkspaces(workspaces, statusOf), [workspaces, sessionsById]);
  const rollup = useMemo(() => attentionSummary(workspaces, statusOf, blockedCountOf), [workspaces, sessionsById]);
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
          const status = statusOf(ws);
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
                    active ? "bg-primary/10" : "hover:bg-muted/60",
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
            onClick={() => onOpenSettings()}
            title="Settings"
            className="rounded p-1.5 text-muted-foreground/50 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Settings className="size-3.5" />
          </button>
          {currentVersion && (
            <VersionNavButton version={currentVersion} expanded={false} onClick={() => onOpenSettings("about")} />
          )}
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
            style={{ color: "var(--primary)" }}
          >
            ATELIER
          </span>
          {import.meta.env.DEV && (
            <span
              className="rounded px-1 font-mono text-[8px] font-semibold tracking-[0.15em] uppercase"
              style={{ background: "var(--primary-glow)", color: "var(--primary)" }}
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

      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <span className="text-[9px] font-medium tracking-[0.2em] text-muted-foreground/50 uppercase">
          Workspaces
        </span>
        {rollup && (
          <span className="font-mono text-[9px] tracking-wide text-muted-foreground/50">
            {rollup}
          </span>
        )}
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
          <EmptyState title="No workspaces yet." action={{ label: "New workspace", onClick: onNewWorkspace }} />
        ) : visibleWorkspaces.length === 0 ? (
          <EmptyState title="No matches." />
        ) : (
          <ul className="flex flex-col">
            {visibleWorkspaces.map((ws, i) => {
              const sessions = sessionsById.get(ws.id) ?? [];
              const status = statusOf(ws);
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
                  blockedCount={countByStatus(sessions, "blocked")}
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
          onClick={() => onOpenSettings()}
          className="flex items-center gap-2 rounded px-2 py-1.5 text-muted-foreground/60 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Settings className="size-3.5" />
          <span className="font-mono text-[10px] tracking-wider">Settings</span>
        </button>
        {currentVersion && (
          <VersionNavButton version={currentVersion} expanded={true} onClick={() => onOpenSettings("about")} />
        )}
      </div>
    </aside>
  );
}
