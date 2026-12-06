import { Fragment, useMemo, useState, useCallback, useEffect, useRef } from "react";
import { Plus, Search, X } from "lucide-react";
import {
  ContextMenu,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { WorkspaceAvatar } from "@/components/atoms/WorkspaceAvatar";
import { EmptyState } from "@/components/atoms/EmptyState";
import { IconButton } from "@/components/atoms/IconButton";
import { WorkspaceRow } from "@/components/molecules/WorkspaceRow";
import { WorkspaceContextMenu } from "@/components/molecules/WorkspaceContextMenu";
import { cn } from "@/lib/utils";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import { useSettings } from "@/store/settings";
import { aggregateStatus, countByStatus, statusDescription, type SessionStatus } from "@/lib/sessionStatus";
import { collectLeaves } from "@/lib/paneTree";
import { attentionSummary, attentionTotal } from "@/lib/workspaceSort";
import { BLOCKED_BADGE_CLASSES } from "@/lib/blockedBadgeClasses";
import { ATTENTION_BUTTON_CLASSES } from "@/lib/attentionButtonClasses";
import { groupWorkspaces, groupRollup } from "@/lib/workspaceGroups";
import { WorkspaceGroupHeader } from "@/components/molecules/WorkspaceGroupHeader";
import { EmptyProjectGroup } from "@/components/molecules/EmptyProjectGroup";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { StatusDot } from "@/components/atoms/StatusDot";
import { sessionLabel } from "@/lib/sessionLabel";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { staggerDelayStyle } from "@/lib/staggerDelayStyle";
import { findTypeAheadIndex } from "@/lib/sidebarTypeAhead";
import { onFormEscape } from "@/lib/onFormEscape";
import { NEW_WORKSPACE_ACTION, NEW_WORKSPACE_LABEL } from "@/lib/openFolderWorkspace";

// Shared by the group toggle's rendered id and handleListKeyDown's lookup of
// it, so the two stay in lockstep the way panelId already does above.
function groupToggleId(key: string): string {
  return `group-toggle-${key}`;
}

type WorkspaceScope = "all" | "local" | "remote";

const SCOPE_OPTIONS = ["all", "local", "remote"] as const;
const SCOPE_LABELS: Record<WorkspaceScope, string> = { all: "All", local: "Local", remote: "Remote" };

type SidebarProps = {
  onNewWorkspace: () => void;
  // Opens the shared New workspace dialog pre-scoped to a project (the
  // empty-group affordance used to redirect to the project screen instead).
  onNewWorkspaceInProject?: (projectId: string) => void;
  onOpenWorkspace: (id: string) => void;
  // Opens a specific session inside a workspace (the session layer under the
  // active workspace's row). Optional so the sidebar still renders without it.
  onOpenSession?: (workspaceId: string, sessionId: string) => void;
  width: number;
  collapsed: boolean;
  onOpenProject: (projectId: string) => void;
  blockedSessionCount: number;
  onOpenAttentionQueue: () => void;
  // Mirrors mainView.kind === "workspace" in App — also true for the
  // no-active-workspace Dashboard fallback, but activeId is null there so no
  // row can match it anyway. The active workspace should only be highlighted
  // while its pane tree is actually in view, not while Settings/Dashboard/a
  // Project screen covers it.
  isWorkspaceView: boolean;
  // The project whose screen is the current main view, if any.
  activeProjectId?: string;
};

export function Sidebar({
  onNewWorkspace,
  onNewWorkspaceInProject,
  onOpenWorkspace,
  onOpenSession,
  width,
  collapsed,
  onOpenProject,
  blockedSessionCount,
  onOpenAttentionQueue,
  isWorkspaceView,
  activeProjectId,
}: SidebarProps) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const projects = useProjects((s) => s.projects);
  const [filter, setFilter] = useState("");
  const [scope, setScope] = useState<WorkspaceScope>("all");
  const activeSessionId = activeId ? layouts[activeId]?.activeSessionId : undefined;
  const collapsedSidebarGroups = useSettings((s) => s.layout.collapsedSidebarGroups);
  const updateLayout = useSettings((s) => s.updateLayout);
  const collapsedGroups = useMemo(() => new Set(collapsedSidebarGroups), [collapsedSidebarGroups]);
  const reducedMotion = useReducedMotion();
  const asideRef = useRef<HTMLElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const typeAheadRef = useRef({ buffer: "", anchorIndex: -1, timer: undefined as ReturnType<typeof setTimeout> | undefined });

  useEffect(() => () => clearTimeout(typeAheadRef.current.timer), []);

  const toggleGroup = useCallback(
    (key: string) => {
      const next = new Set(useSettings.getState().layout.collapsedSidebarGroups);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      void updateLayout({ collapsedSidebarGroups: Array.from(next) });
    },
    [updateLayout],
  );

  // Ctrl+Shift+E (see useGlobalShortcuts) — jumps straight to the workspace
  // list instead of tabbing through the whole header.
  useEffect(() => {
    function focusList() {
      const el = asideRef.current;
      if (!el) return;
      const target = el.querySelector<HTMLButtonElement>("[data-ws-btn]") ?? el.querySelector<HTMLButtonElement>("button");
      target?.focus();
    }
    window.addEventListener("focus-sidebar", focusList);
    return () => window.removeEventListener("focus-sidebar", focusList);
  }, []);

  // Delegated arrow-key navigation over the full flattened row order (pinned
  // + every visible group's rows), so Up/Down cross group boundaries instead
  // of wrapping within a single <ul>. Left/Right collapse or expand whichever
  // group the focused row (or its toggle) belongs to. Typing jumps focus to
  // the next row whose name starts with the typed buffer.
  function handleListKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target.tagName !== "BUTTON") return;
    const isRow = target.matches("[data-ws-btn]");
    const groupEl = target.closest<HTMLElement>("[data-group-key]");
    const isGroupToggle = groupEl ? target.id === groupToggleId(groupEl.dataset.groupKey!) : false;

    // Modifier combos (e.g. Ctrl+Alt+ArrowDown to focus the pane below) are
    // left alone here so they still reach useGlobalShortcuts' window-level
    // listener — this handler must never call stopPropagation for the same
    // reason, since that would cut the native event off before it gets there.
    const hasModifier = e.ctrlKey || e.metaKey || e.altKey;

    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !hasModifier) {
      if (!isRow) return;
      e.preventDefault();
      const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-ws-btn]"));
      const idx = items.indexOf(target as HTMLButtonElement);
      if (idx === -1) return;
      const next = e.key === "ArrowDown"
        ? items[(idx + 1) % items.length]
        : items[(idx - 1 + items.length) % items.length];
      next?.focus();
      return;
    }

    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !hasModifier) {
      if (!isRow && !isGroupToggle) return;
      if (!groupEl) return;
      const key = groupEl.dataset.groupKey!;
      const isCollapsed = collapsedGroups.has(key);
      if (e.key === "ArrowLeft" && !isCollapsed) {
        e.preventDefault();
        // Focus the toggle before collapsing — the row being collapsed is
        // about to unmount, but the toggle already exists in the DOM, so this
        // avoids a focus-loss frame that a post-collapse refocus would need.
        document.getElementById(groupToggleId(key))?.focus();
        toggleGroup(key);
      } else if (e.key === "ArrowRight" && isCollapsed) {
        e.preventDefault();
        toggleGroup(key);
      }
      return;
    }

    if (isRow && e.key.length === 1 && !hasModifier) {
      const state = typeAheadRef.current;
      // A bare space is Space-to-activate on a focused row, not a name
      // character, unless we're already mid-buffer (e.g. matching "My Project").
      if (e.key === " " && !state.buffer) return;
      e.preventDefault();
      if (state.timer) clearTimeout(state.timer);
      const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-ws-btn]"));
      if (!state.buffer) state.anchorIndex = items.indexOf(target as HTMLButtonElement);
      state.buffer += e.key.toLowerCase();
      state.timer = setTimeout(() => { state.buffer = ""; }, 600);

      const names = items.map((b) => b.dataset.workspaceName ?? "");
      const idx = findTypeAheadIndex(names, state.anchorIndex, state.buffer);
      if (idx >= 0) items[idx].focus();
    }
  }

  function renderRow(ws: Workspace, i: number) {
    const sessions = sessionsById.get(ws.id) ?? [];
    const status = statusOf(ws);
    return (
      <Fragment key={ws.id}>
        <WorkspaceRow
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
        {ws.id === activeId && isWorkspaceView ? renderSessions(ws) : null}
      </Fragment>
    );
  }

  function renderSessions(ws: Workspace) {
    const sessions = sessionsById.get(ws.id) ?? [];
    if (sessions.length === 0) return null;
    return (
      <li>
        <ul
          aria-label={`Sessions in ${ws.name}`}
          className="mt-0.5 mb-1 ml-6 flex flex-col gap-0.5 border-l border-border/60 pl-2"
        >
          {sessions.map((session, index) => {
            const label = sessionLabel(session, index);
            const isActive = session.sessionId === activeSessionId;
            const blocked = session.status === "blocked";
            return (
              <li key={session.sessionId}>
                <button
                  type="button"
                  data-session-row
                  aria-current={isActive ? "true" : undefined}
                  aria-label={`${label}, ${statusDescription(session.status)}`}
                  onClick={() => onOpenSession?.(ws.id, session.sessionId)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors focus-ring",
                    isActive
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                    blocked && !isActive && "text-signal-amber",
                  )}
                >
                  <StatusDot status={session.status} size="sm" />
                  <span className="min-w-0 flex-1 truncate font-mono">{label}</span>
                  {blocked && (
                    <span className="shrink-0 font-mono text-xs text-signal-amber">needs you</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </li>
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
  const statusOf = useCallback(
    (ws: Workspace): SessionStatus => aggregateStatus(sessionsById.get(ws.id) ?? []),
    [sessionsById],
  );
  const blockedCountOf = useCallback(
    (ws: Workspace): number => countByStatus(sessionsById.get(ws.id) ?? [], "blocked"),
    [sessionsById],
  );

  // Bundled into one memo so the rail's numeric chip can't skip the same
  // [workspaces, sessionsById] gating every other derived value here uses.
  const attention = useMemo(
    () => ({
      rollup: attentionSummary(workspaces, statusOf, blockedCountOf),
      total: attentionTotal(workspaces, statusOf, blockedCountOf),
    }),
    [workspaces, statusOf, blockedCountOf],
  );
  const { pinned, groups } = useMemo(
    () => groupWorkspaces(workspaces, projects, statusOf, blockedCountOf),
    [workspaces, projects, statusOf, blockedCountOf],
  );
  const q = filter.toLowerCase();
  // Substring match on name, folder, and project label (the command palette
  // uses fuzzy subsequence matching instead — CommandPalette.tsx — but this
  // stays substring-only, matching the sidebar's pre-existing name check).
  // Non-matching rows are hidden outright rather than dimmed (#484) — the
  // group/pinned structure still stays intact, since group headers keep
  // rendering even when their filtered row list is empty.
  function matchesScope(ws: Workspace): boolean {
    if (scope === "local") return !ws.remoteHost;
    if (scope === "remote") return !!ws.remoteHost;
    return true;
  }
  function matchesFilter(ws: Workspace): boolean {
    if (!matchesScope(ws)) return false;
    if (!q) return true;
    const project = projects.find((p) => p.id === ws.projectId);
    return (
      ws.name.toLowerCase().includes(q) ||
      ws.folder.toLowerCase().includes(q) ||
      (project?.name.toLowerCase().includes(q) ?? false)
    );
  }
  const visiblePinned = pinned.filter(matchesFilter);
  const isFiltering = q !== "" || scope !== "all";
  const matchCount = [...pinned, ...groups.flatMap((g) => g.workspaces)].filter(matchesFilter).length;
  const hasAnyMatch = !isFiltering || matchCount > 0;

  const newWorkspaceButton = (side: "bottom" | "right") => (
    <Tooltip>
      <TooltipTrigger asChild>
        <IconButton icon={Plus} label={NEW_WORKSPACE_ACTION} size="md" onClick={onNewWorkspace} />
      </TooltipTrigger>
      <TooltipContent side={side}>{NEW_WORKSPACE_LABEL}</TooltipContent>
    </Tooltip>
  );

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
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative rounded-md p-1 transition-colors",
                    active ? "bg-primary/10" : "hover:bg-surface-2",
                  )}
                >
                  <WorkspaceAvatar name={ws.name} status={status} />
                  {blocked > 0 && (
                    <span
                      data-testid="rail-blocked-badge"
                      className={cn(
                        BLOCKED_BADGE_CLASSES,
                        "absolute -top-0.5 -right-0.5 min-w-[0.9rem] rounded-full px-0.5 text-center text-xs leading-[0.9rem]",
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
          <WorkspaceContextMenu workspace={ws} onOpen={() => onOpenWorkspace(ws.id)} />
        </ContextMenu>
      );
    };

    return (
      <nav
        ref={asideRef}
        aria-label="Projects"
        className="flex h-full shrink-0 flex-col items-center gap-1 overflow-y-auto bg-card py-2"
        style={{ width }}
      >
        {newWorkspaceButton("right")}
        {attention.rollup && (
          <Tooltip>
            <TooltipTrigger asChild>
              {/* Non-interactive info chip made focusable so keyboard/AT users
                  can still reach its tooltip content — no action to trigger. */}
              <span
                data-testid="rail-attention-chip"
                // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                tabIndex={0}
                aria-label={attention.rollup}
                className="sticky top-0 z-10 mb-1 rounded-md border border-border px-1 font-mono text-xs font-semibold tabular-nums text-subtle-foreground"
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
      </nav>
    );
  }

  return (
    <nav ref={asideRef} aria-label="Projects" className="flex h-full shrink-0 flex-col bg-card" style={{ width }}>
      <div className="flex items-center justify-between px-4 pt-4 pb-1">
        <span className="text-xs font-medium tracking-[0.2em] text-subtle-foreground uppercase">
          Projects
        </span>
        {newWorkspaceButton("bottom")}
      </div>

      {attention.rollup && (blockedSessionCount > 0 ? (
        <button
          type="button"
          onClick={onOpenAttentionQueue}
          className={cn(ATTENTION_BUTTON_CLASSES, "w-full px-4 py-1 text-left")}
        >
          {attention.rollup}
        </button>
      ) : (
        <div className="w-full px-4 py-1 font-mono text-xs text-subtle-foreground">
          {attention.rollup}
        </div>
      ))}

      <div className="px-3 pb-1">
        <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/20 px-2 py-1 focus-ring">
          <Search className="size-2.5 shrink-0 text-subtle-foreground" />
          <input
            ref={filterInputRef}
            id="workspace-filter"
            aria-label="Filter workspaces"
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={onFormEscape(() => setFilter(""))}
            placeholder="Filter…"
            className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-subtle-foreground"
          />
          {filter && (
            <>
              <span
                role="status"
                aria-label={`${matchCount} match${matchCount === 1 ? "" : "es"}`}
                className="shrink-0 font-mono text-xs text-subtle-foreground tabular-nums"
              >
                {matchCount}
              </span>
              <IconButton
                icon={X}
                label="Clear filter"
                size="sm"
                onClick={() => {
                  setFilter("");
                  filterInputRef.current?.focus();
                }}
              />
            </>
          )}
        </div>
      </div>

      <div className="px-3 pb-1">
        <SegmentedControl
          value={scope}
          options={SCOPE_OPTIONS}
          labels={SCOPE_LABELS}
          onChange={setScope}
        />
      </div>

      {/* Not itself interactive — captures bubbled keydown for typeahead/arrow-key
          navigation that focuses the real, natively-focusable <button>s inside
          (see handleListKeyDown), so it carries neither a role nor a tabIndex. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div className="flex-1 overflow-y-auto px-2 pb-3" onKeyDown={handleListKeyDown}>
        {pinned.length === 0 && groups.length === 0 ? (
          <EmptyState
            title="No workspaces yet."
            description="Pick a folder to get started."
            action={{ label: NEW_WORKSPACE_LABEL, onClick: onNewWorkspace }}
          />
        ) : isFiltering && !hasAnyMatch ? (
          <EmptyState title="No matches." />
        ) : (
          <div className="flex flex-col gap-1">
            {visiblePinned.length > 0 && <ul className="flex flex-col">{visiblePinned.map((ws, i) => renderRow(ws, i))}</ul>}
            {groups.map((group) => {
              const panelId = `workspace-group-${group.key}`;
              const visibleGroupWorkspaces = group.workspaces.filter(matchesFilter);
              // A collapsed group must still surface its own match while
              // filtering — otherwise a hit hidden inside a collapsed group
              // renders as an empty tree with no visible match and no
              // "No matches." state either.
              const forcedOpen = isFiltering && visibleGroupWorkspaces.length > 0;
              const collapsed = collapsedGroups.has(group.key) && !forcedOpen;
              return (
                <div key={group.key} data-group-key={group.key}>
                  <WorkspaceGroupHeader
                    label={group.label}
                    count={visibleGroupWorkspaces.length}
                    rollup={groupRollup(group)}
                    collapsed={collapsed}
                    onToggle={() => toggleGroup(group.key)}
                    host={group.host}
                    onOpen={() => onOpenProject(group.key)}
                    current={group.key === activeProjectId}
                    panelId={panelId}
                    toggleId={groupToggleId(group.key)}
                  />
                  {!collapsed && (
                    group.workspaces.length === 0 ? (
                      q ? null : (
                        <div id={panelId}>
                          <EmptyProjectGroup
                            projectLabel={group.label}
                            onNewWorkspace={() => onNewWorkspaceInProject?.(group.key)}
                          />
                        </div>
                      )
                    ) : (
                      <ul id={panelId} className="flex flex-col">{visibleGroupWorkspaces.map((ws, i) => renderRow(ws, i))}</ul>
                    )
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </nav>
  );
}
