import { useMemo, useState, useCallback } from "react";
import { Search } from "lucide-react";
import {
  ContextMenu,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { WorkspaceAvatar } from "@/components/atoms/WorkspaceAvatar";
import { EmptyState } from "@/components/atoms/EmptyState";
import { WorkspaceRow } from "@/components/molecules/WorkspaceRow";
import { WorkspaceContextMenu } from "@/components/molecules/WorkspaceContextMenu";
import { cn } from "@/lib/utils";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import { useSettings } from "@/store/settings";
import { aggregateStatus, countByStatus, type SessionStatus } from "@/lib/sessionStatus";
import { collectLeaves } from "@/lib/paneTree";
import { sortWorkspaces, attentionSummary, attentionTotal } from "@/lib/workspaceSort";
import { BLOCKED_BADGE_CLASSES } from "@/lib/blockedBadgeClasses";
import { ATTENTION_BUTTON_CLASSES } from "@/lib/attentionButtonClasses";
import { groupWorkspaces } from "@/lib/workspaceGroups";
import { WorkspaceGroupHeader } from "@/components/molecules/WorkspaceGroupHeader";
import { EmptyProjectGroup } from "@/components/molecules/EmptyProjectGroup";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { staggerDelayStyle } from "@/lib/staggerDelayStyle";

type SidebarProps = {
  onNewWorkspace: () => void;
  onOpenWorkspace: (id: string) => void;
  width: number;
  collapsed: boolean;
  onOpenProject: (projectId: string) => void;
  blockedSessionCount: number;
  onGoToNextBlocked: () => void;
  // Mirrors mainView.kind === "workspace" in App — also true for the
  // no-active-workspace Dashboard fallback, but activeId is null there so no
  // row can match it anyway. The active workspace should only be highlighted
  // while its pane tree is actually in view, not while Settings/Dashboard/a
  // Project screen covers it.
  isWorkspaceView: boolean;
};

export function Sidebar({
  onNewWorkspace,
  onOpenWorkspace,
  width,
  collapsed,
  onOpenProject,
  blockedSessionCount,
  onGoToNextBlocked,
  isWorkspaceView,
}: SidebarProps) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const projects = useProjects((s) => s.projects);
  const [filter, setFilter] = useState("");
  const collapsedSidebarGroups = useSettings((s) => s.layout.collapsedSidebarGroups);
  const updateLayout = useSettings((s) => s.updateLayout);
  const collapsedGroups = useMemo(() => new Set(collapsedSidebarGroups), [collapsedSidebarGroups]);
  const reducedMotion = useReducedMotion();

  const toggleGroup = useCallback(
    (key: string) => {
      const next = new Set(useSettings.getState().layout.collapsedSidebarGroups);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      void updateLayout({ collapsedSidebarGroups: Array.from(next) });
    },
    [updateLayout],
  );

  function renderRow(ws: Workspace, i: number) {
    const sessions = sessionsById.get(ws.id) ?? [];
    const status = statusOf(ws);
    return (
      <WorkspaceRow
        key={ws.id}
        workspace={ws}
        active={ws.id === activeId && isWorkspaceView}
        sessionCount={sessions.length}
        status={status}
        blockedCount={countByStatus(sessions, "blocked")}
        hasFlagged={sessions.some((s) => s.flagged)}
        hasExited={sessions.length > 0 && sessions.every((s) => s.status === "exited")}
        hasUnread={sessions.some((s) => s.unread)}
        style={staggerDelayStyle(i, 30, reducedMotion)}
        onOpen={() => onOpenWorkspace(ws.id)}
      />
    );
  }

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
  // Bundled into one memo so the rail's numeric chip can't skip the same
  // [workspaces, sessionsById] gating every other derived value here uses.
  const attention = useMemo(
    () => ({
      rollup: attentionSummary(workspaces, statusOf, blockedCountOf),
      total: attentionTotal(workspaces, statusOf, blockedCountOf),
    }),
    [workspaces, sessionsById],
  );
  const { pinned, groups } = useMemo(
    () => groupWorkspaces(workspaces, projects, statusOf),
    [workspaces, projects, sessionsById],
  );
  const q = filter.toLowerCase();
  const visibleWorkspaces = q
    ? sortedWorkspaces.filter((ws) => ws.name.toLowerCase().includes(q))
    : sortedWorkspaces;

  if (collapsed) {
    const renderAvatar = (ws: Workspace) => {
      const status = statusOf(ws);
      const active = ws.id === activeId && isWorkspaceView;
      const blocked = blockedCountOf(ws);
      return (
        <ContextMenu key={ws.id}>
          <Tooltip>
            <TooltipTrigger asChild>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  onClick={() => onOpenWorkspace(ws.id)}
                  aria-label={blocked > 0 ? `${ws.name}, ${blocked} blocked` : ws.name}
                  className={cn(
                    "relative rounded p-1 transition-colors",
                    active ? "bg-primary/10" : "hover:bg-surface-2",
                  )}
                >
                  <WorkspaceAvatar name={ws.name} status={status} />
                  {blocked > 0 && (
                    <span
                      data-testid="rail-blocked-badge"
                      className={cn(
                        BLOCKED_BADGE_CLASSES,
                        "absolute -top-0.5 -right-0.5 min-w-[0.9rem] rounded-full px-0.5 text-center text-[9px] leading-[0.9rem]",
                      )}
                    >
                      {blocked}
                    </span>
                  )}
                </button>
              </ContextMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{ws.name}</TooltipContent>
          </Tooltip>
          <WorkspaceContextMenu workspace={ws} />
        </ContextMenu>
      );
    };

    return (
      <aside
        aria-label="Workspaces"
        className="flex h-full shrink-0 flex-col items-center gap-1 overflow-y-auto bg-card py-2"
        style={{ width }}
      >
        {attention.rollup && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                data-testid="rail-attention-chip"
                tabIndex={0}
                aria-label={attention.rollup}
                className="sticky top-0 z-10 mb-1 rounded border border-border px-1 font-mono text-micro font-semibold tabular-nums text-subtle-foreground"
              >
                {attention.total}
              </span>
            </TooltipTrigger>
            <TooltipContent side="right">{attention.rollup}</TooltipContent>
          </Tooltip>
        )}
        {pinned.map(renderAvatar)}
        {groups
          .filter((group) => group.workspaces.length > 0)
          .map((group, i) => (
            <div key={group.key} className="flex flex-col items-center gap-1">
              {i > 0 && <div className="my-0.5 h-px w-6 bg-border" />}
              {group.workspaces.map(renderAvatar)}
            </div>
          ))}
      </aside>
    );
  }

  return (
    <aside aria-label="Workspaces" className="flex h-full shrink-0 flex-col bg-card" style={{ width }}>
      <div className="px-4 pt-4 pb-1">
        <span className="text-micro font-medium tracking-[0.2em] text-subtle-foreground uppercase">
          Projects
        </span>
      </div>

      {attention.rollup && (blockedSessionCount > 0 ? (
        <button
          type="button"
          onClick={onGoToNextBlocked}
          className={cn(ATTENTION_BUTTON_CLASSES, "w-full px-4 py-1 text-left")}
        >
          {attention.rollup}
        </button>
      ) : (
        <div className="w-full px-4 py-1 font-mono text-micro text-subtle-foreground">
          {attention.rollup}
        </div>
      ))}

      {workspaces.length > 3 && (
        <div className="px-3 pb-1">
          <div className="flex items-center gap-1.5 rounded border border-border bg-muted/20 px-2 py-1">
            <Search className="size-2.5 shrink-0 text-subtle-foreground" />
            <input
              id="workspace-filter"
              aria-label="Filter workspaces"
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter…"
              className="min-w-0 flex-1 bg-transparent font-mono text-micro text-foreground outline-none placeholder:text-subtle-foreground"
            />
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {pinned.length === 0 && groups.length === 0 ? (
          <EmptyState
            title="No workspaces yet."
            description="Create one to get started."
            action={{ label: "New workspace", onClick: onNewWorkspace }}
          />
        ) : q && visibleWorkspaces.length === 0 ? (
          <EmptyState title="No matches." />
        ) : q ? (
          <ul className="flex flex-col">{visibleWorkspaces.map((ws, i) => renderRow(ws, i))}</ul>
        ) : (
          <div className="flex flex-col gap-1">
            {pinned.length > 0 && <ul className="flex flex-col">{pinned.map((ws, i) => renderRow(ws, i))}</ul>}
            {groups.map((group) => {
              const panelId = `workspace-group-${group.key}`;
              return (
                <div key={group.key}>
                  <WorkspaceGroupHeader
                    label={group.label}
                    count={group.workspaces.length}
                    collapsed={collapsedGroups.has(group.key)}
                    onToggle={() => toggleGroup(group.key)}
                    host={group.host}
                    onOpen={() => onOpenProject(group.key)}
                    panelId={panelId}
                  />
                  {!collapsedGroups.has(group.key) && (
                    group.workspaces.length === 0 ? (
                      <div id={panelId}>
                        <EmptyProjectGroup
                          projectLabel={group.label}
                          onNewWorkspace={() => onOpenProject(group.key)}
                        />
                      </div>
                    ) : (
                      <ul id={panelId} className="flex flex-col">{group.workspaces.map((ws, i) => renderRow(ws, i))}</ul>
                    )
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
