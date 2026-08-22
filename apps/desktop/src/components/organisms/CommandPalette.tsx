import { Fragment, useEffect, useRef, useState } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Search, Settings, Plus, SquareTerminal, Bot, SplitSquareHorizontal, SplitSquareVertical, X, CircleHelp, ArrowRightCircle } from "lucide-react";
import { EmptyState } from "@/components/atoms/EmptyState";
import { CommandPaletteWorkspaceItem, type WorkspaceItem } from "@/components/molecules/CommandPaletteWorkspaceItem";
import { CommandPaletteGhostItem } from "@/components/molecules/CommandPaletteGhostItem";
import { CommandPaletteActionItem } from "@/components/molecules/CommandPaletteActionItem";
import { CommandPaletteSectionHeader } from "@/components/molecules/CommandPaletteSectionHeader";
import { CommandPaletteOptionRow } from "@/components/molecules/CommandPaletteOptionRow";
import { CommandPaletteDivider } from "@/components/molecules/CommandPaletteDivider";
import { CommandPaletteMruItem, type MruItem } from "@/components/molecules/CommandPaletteMruItem";
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from "@/components/ui/dialog";
import { useWorkspaces, findOrCreateProjectByFolder } from "@/store/workspaces";
import { useSessionMru } from "@/store/sessionMru";
import { useCommandPaletteStore } from "@/store/commandPalette";
import { fuzzyMatch } from "@/lib/fuzzyMatch";
import { findLeaf } from "@/lib/paneTree";
import { sessionKindLabel } from "@/lib/sessionKindIcon";
import type { SessionStatus } from "@/lib/sessionStatus";
import type { AgentId } from "@/lib/agents";
import type { LucideIcon } from "lucide-react";

type Props = {
  open: boolean;
  onClose: () => void;
  onSelectWorkspace: (id: string) => void;
  onNewWorkspace: () => void;
  onOpenSettings: () => void;
  onShowShortcuts: () => void;
  sessionActionsEnabled: boolean;
  hasFocusedSession: boolean;
  onNewTerminalSession: () => void;
  onNewAgentSession: () => void;
  onSplitHorizontal: () => void;
  onSplitVertical: () => void;
  onCloseFocusedPane: () => void;
  blockedSessionCount: number;
  onGoToNextBlocked: () => void;
};

type GhostItem = { kind: "ghost"; id: string; name: string; folder: string; remoteHost?: string; agentId: string; projectId?: string };
type ActionItem = { kind: "action"; id: string; label: string; hint: string; icon: LucideIcon; onSelect: () => void };
type Item = WorkspaceItem | GhostItem | ActionItem | MruItem;

const MRU_VISIBLE_LIMIT = 8;

// At most ties the weakest possible single-character fuzzy name/folder match
// (which scores 1 point with no bonuses) — never higher — so a status keyword
// like "blocked" can't outrank a genuine multi-character name match.
const STATUS_MATCH_SCORE = 1;

// Exact-prefix rather than fuzzy: the status vocabulary (blocked/working/done/
// idle/exited) is short enough that a fuzzy subsequence match (e.g. "d" or
// "de") would false-positive against nearly every status.
function statusPrefixMatch(status: SessionStatus, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q.length > 0 && status.startsWith(q);
}

// Cumulative start index of each group within the flat keyboard-nav space,
// derived from group sizes so adding/removing a group can't desync the
// per-item `data-index` values from `activeIndex`.
function groupOffsets(sizes: number[]): number[] {
  const offsets: number[] = [];
  let total = 0;
  for (const size of sizes) {
    offsets.push(total);
    total += size;
  }
  return offsets;
}

export function CommandPalette({
  open,
  onClose,
  onSelectWorkspace,
  onNewWorkspace,
  onOpenSettings,
  onShowShortcuts,
  sessionActionsEnabled,
  hasFocusedSession,
  onNewTerminalSession,
  onNewAgentSession,
  onSplitHorizontal,
  onSplitVertical,
  onCloseFocusedPane,
  blockedSessionCount,
  onGoToNextBlocked,
}: Props) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useWorkspaces((s) => s.layouts);
  const history = useWorkspaces((s) => s.history);
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);
  const jumpToSession = useWorkspaces((s) => s.jumpToSession);
  const mruEntries = useSessionMru((s) => s.entries);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // Exposes open/closed state to useGlobalShortcuts so it can no-op while
  // the palette owns keyboard input.
  useEffect(() => {
    useCommandPaletteStore.getState().setOpen(open);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const item = listRef.current?.querySelector(`[data-index="${activeIndex}"]`) as HTMLElement | undefined;
    item?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const liveIds = new Set(workspaces.map((w) => w.id));

  const nameMatchIndices = new Map<string, number[]>();

  // Pure fuzzy-scoring of `items` against one or more matcher functions —
  // returns each item's best score, the per-matcher scores (so callers can
  // combine a subset of them for a different purpose, e.g. cross-group
  // ranking), and the first matcher's matched-character indices — without
  // mutating anything, so callers decide how (and whether) to record them.
  function scoreByMatchers<T>(
    items: T[],
    matchers: ((item: T) => ReturnType<typeof fuzzyMatch>)[],
  ): { item: T; score: number; matchScores: (number | null)[]; nameMatchIndices: number[] }[] {
    return items
      .map((item) => {
        const matches = matchers.map((matcher) => matcher(item));
        if (matches.every((m) => !m)) return null;
        const matchScores = matches.map((m) => m?.score ?? null);
        const score = Math.max(...matchScores.map((s) => s ?? 0));
        return { item, score, matchScores, nameMatchIndices: matches[0]?.indices ?? [] };
      })
      .filter((x): x is { item: T; score: number; matchScores: (number | null)[]; nameMatchIndices: number[] } => x !== null);
  }

  // Sessions stay searchable once a query is present — fuzzy-matched against
  // the session name and workspace name, and status-prefix-matched against
  // the live session status (so typing "blocked" finds whatever needs you) —
  // not just shown on an empty query. A session whose pane can no longer be
  // found (background workspace, closed session) can't be status-matched:
  // it only has the denormalized MRU snapshot, no live status to search.
  const mruScored = scoreByMatchers(
    mruEntries.filter((e) => liveIds.has(e.workspaceId)).map((e) => {
      const leaf = findLeaf(layouts[e.workspaceId]?.root ?? null, e.sessionId);
      return { ...e, status: leaf?.session.status, name: e.sessionName ?? sessionKindLabel(e.sessionKind) };
    }),
    [
      (e) => fuzzyMatch(e.name, query),
      (e) => fuzzyMatch(e.workspaceName, query),
      (e) => (e.status && statusPrefixMatch(e.status, query) ? { score: STATUS_MATCH_SCORE, indices: [] } : null),
    ],
  );
  // Cross-group ranking deliberately excludes the workspace-name matcher
  // (index 1): it scores identically to the workspace group's own name match
  // on the same query, so including it would always tie — and a tie hands
  // the win to MRU, meaning a session would always out-rank the exact
  // workspace it belongs to. Only a session's own name or status should be
  // able to win that contest — and since that same `rank` also drives the
  // group's own sort order (not just its `score`, which still includes the
  // workspace-name matcher), the row that wins the cross-group comparison is
  // guaranteed to be the row actually rendered at index 0.
  const mruRanked = mruScored
    .map((s) => ({ ...s, rank: Math.max(s.matchScores[0] ?? -Infinity, s.matchScores[2] ?? -Infinity) }))
    .sort((a, b) => b.rank - a.rank || b.score - a.score || b.item.timestamp - a.item.timestamp);
  const mruTopScore = mruRanked.length > 0 ? mruRanked[0].rank : -Infinity;
  const mruItems: Item[] = mruRanked
    .slice(0, MRU_VISIBLE_LIMIT)
    .map(({ item: e, nameMatchIndices: indices }) => {
      nameMatchIndices.set(`mru:${e.workspaceId}:${e.sessionId}`, indices);
      return {
        kind: "mru",
        id: `${e.workspaceId}:${e.sessionId}`,
        workspaceId: e.workspaceId,
        sessionId: e.sessionId,
        workspaceName: e.workspaceName,
        sessionKind: e.sessionKind,
        sessionName: e.sessionName,
        status: e.status,
        timestamp: e.timestamp,
      };
    });

  // Sort active workspaces by fuzzy-match score, tiebreaking on
  // most-recently-opened using history order (or plain recency when the
  // query is empty and every score ties at 0).
  const historyOrder = new Map(history.map((h, i) => [h.id, i]));
  const wsScored = scoreByMatchers(workspaces, [(w) => fuzzyMatch(w.name, query), (w) => fuzzyMatch(w.folder, query)])
    .sort((a, b) => b.score - a.score || (historyOrder.get(a.item.id) ?? Infinity) - (historyOrder.get(b.item.id) ?? Infinity));
  const wsTopScore = wsScored.length > 0 ? wsScored[0].score : -Infinity;
  const wsItems: Item[] = wsScored.map(({ item: w, nameMatchIndices: indices }) => {
    nameMatchIndices.set(`ws:${w.id}`, indices);
    return {
      kind: "workspace",
      id: w.id,
      type: w.type,
      name: w.name,
      folder: w.folder,
      remoteHost: w.remoteHost,
      running: !!layouts[w.id],
    };
  });

  // Recent sessions normally lead (matching the empty-query "MRU first" UX).
  // Once a query narrows things down, the group with the stronger match
  // leads — but the comparison is deliberately asymmetric: mruTopScore is a
  // session's own name/status rank (workspace-name matches don't count, see
  // above), while wsTopScore is the workspace's full name/folder score. A
  // session found only via its workspace's name should never outrank that
  // exact workspace.
  const mruFirst = query.trim() === "" || mruTopScore >= wsTopScore;

  // Ghost items: workbench history entries not currently in workspaces
  const ghostItems: Item[] = scoreByMatchers(
    history.filter((h) => !liveIds.has(h.id)),
    [(h) => fuzzyMatch(h.name, query), (h) => fuzzyMatch(h.folder, query)],
  )
    .sort((a, b) => b.score - a.score)
    .map(({ item: h, nameMatchIndices: indices }) => {
      nameMatchIndices.set(`ghost:${h.id}`, indices);
      return {
        kind: "ghost",
        id: h.id,
        name: h.name,
        folder: h.folder,
        remoteHost: h.remoteHost,
        agentId: h.agentId,
        projectId: h.projectId,
      };
    });

  const mkAction = (id: string, label: string, hint: string, icon: LucideIcon, fn: () => void): ActionItem => ({
    kind: "action",
    id,
    label,
    hint,
    icon,
    onSelect: () => { onClose(); fn(); },
  });

  const goToNextBlockedAction = mkAction(
    "go-to-next-blocked",
    "Go to next agent that needs you",
    "Ctrl+Enter",
    ArrowRightCircle,
    onGoToNextBlocked,
  );

  const allActions: ActionItem[] = [
    // Ranked first among actions whenever something needs you — otherwise it's just another action.
    ...(blockedSessionCount > 0 ? [goToNextBlockedAction] : []),
    mkAction("settings", "Open Settings", "", Settings, onOpenSettings),
    mkAction("new", "New workspace", "Ctrl+Shift+N", Plus, onNewWorkspace),
    ...(sessionActionsEnabled
      ? [
          mkAction("new-terminal", "New terminal", "Ctrl+Shift+S", SquareTerminal, onNewTerminalSession),
          mkAction("new-agent-session", "New agent session", "Ctrl+Shift+T", Bot, onNewAgentSession),
        ]
      : []),
    ...(sessionActionsEnabled && hasFocusedSession
      ? [
          mkAction("split-horizontal", "Split pane right", "Ctrl+Alt+→", SplitSquareHorizontal, onSplitHorizontal),
          mkAction("split-vertical", "Split pane down", "Ctrl+Alt+↓", SplitSquareVertical, onSplitVertical),
          mkAction("close-pane", "Close focused pane", "", X, onCloseFocusedPane),
        ]
      : []),
    mkAction("shortcuts", "Show Keyboard Shortcuts", "?", CircleHelp, onShowShortcuts),
    ...(blockedSessionCount > 0 ? [] : [goToNextBlockedAction]),
  ];
  const actionItems: Item[] = allActions.filter((a) => {
    const labelMatch = fuzzyMatch(a.label, query);
    if (!labelMatch) return false;
    nameMatchIndices.set(`action:${a.id}`, labelMatch.indices);
    return true;
  });

  // Section order follows mruFirst so the flat keyboard-nav space (and its
  // Enter target) always matches what's rendered first on screen.
  const mruSection = { key: "mru", label: "Recent sessions", items: mruItems };
  const wsSection = { key: "workspace", label: "Workspaces", items: wsItems };
  const sections = [
    ...(mruFirst ? [mruSection, wsSection] : [wsSection, mruSection]),
    { key: "ghost", label: "Recent", items: ghostItems },
    { key: "action", label: "Actions", items: actionItems },
  ];
  const sectionStarts = groupOffsets(sections.map((s) => s.items.length));

  const items: Item[] = sections.flatMap((s) => s.items);
  const selected = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1;

  // Recreates a deleted workspace from its history entry, resolving a
  // project for it (reusing the original if the snapshot predates projects)
  // before opening it — shared by both places a ghost item can be activated
  // (Enter on the selected row, clicking a ghost row directly).
  async function openGhost(ghost: GhostItem) {
    const projectId = ghost.projectId ?? await findOrCreateProjectByFolder(ghost.folder, ghost.agentId as AgentId, ghost.remoteHost);
    const id = await create({ name: ghost.name, folder: ghost.folder, agentId: ghost.agentId as AgentId, remoteHost: ghost.remoteHost, projectId });
    openWorkspace(id);
    onClose();
  }

  function activate(i: number) {
    const item = items[i];
    if (!item) return;
    if (item.kind === "mru") { jumpToSession(item.workspaceId, item.sessionId); onClose(); }
    else if (item.kind === "workspace") { onSelectWorkspace(item.id); onClose(); }
    else if (item.kind === "ghost") void openGhost(item as GhostItem);
    else item.onSelect();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setActiveIndex((i) => Math.min(i + 1, items.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIndex((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") activate(selected);
  }

  const isEmpty = items.length === 0;

  function renderItem(item: Item, i: number) {
    const isActive = i === selected;
    if (item.kind === "mru") {
      return (
        <CommandPaletteOptionRow key={item.id} id={`cp-opt-${i}`} isActive={isActive} index={i}>
          <CommandPaletteMruItem
            item={item}
            isActive={isActive}
            matchIndices={nameMatchIndices.get(`mru:${item.workspaceId}:${item.sessionId}`) ?? []}
            onActivate={() => { jumpToSession(item.workspaceId, item.sessionId); onClose(); }}
            onHover={() => setActiveIndex(i)}
          />
        </CommandPaletteOptionRow>
      );
    }
    if (item.kind === "workspace") {
      return (
        <CommandPaletteOptionRow key={item.id} id={`cp-opt-${i}`} isActive={isActive} index={i}>
          <CommandPaletteWorkspaceItem
            item={item}
            isActive={isActive}
            matchIndices={nameMatchIndices.get(`ws:${item.id}`) ?? []}
            onActivate={() => { onSelectWorkspace(item.id); onClose(); }}
            onHover={() => setActiveIndex(i)}
          />
        </CommandPaletteOptionRow>
      );
    }
    if (item.kind === "ghost") {
      return (
        <CommandPaletteOptionRow key={item.id} id={`cp-opt-${i}`} isActive={isActive} index={i}>
          <CommandPaletteGhostItem
            item={item}
            isActive={isActive}
            matchIndices={nameMatchIndices.get(`ghost:${item.id}`) ?? []}
            onActivate={() => void openGhost(item)}
            onHover={() => setActiveIndex(i)}
          />
        </CommandPaletteOptionRow>
      );
    }
    return (
      <CommandPaletteOptionRow key={item.id} id={`cp-opt-${i}`} isActive={isActive} index={i}>
        <CommandPaletteActionItem
          item={item}
          isActive={isActive}
          matchIndices={nameMatchIndices.get(`action:${item.id}`) ?? []}
          onHover={() => setActiveIndex(i)}
        />
      </CommandPaletteOptionRow>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogPortal>
        <DialogOverlay
          onClick={onClose}
          style={{ background: "oklch(0 0 0 / 60%)", backdropFilter: "blur(2px)" }}
        />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          className="fixed left-1/2 top-[18vh] z-50 w-full max-w-lg -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-card shadow-[var(--elevation-3)] outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
        >
          <DialogTitle className="sr-only">Command Palette</DialogTitle>
          {/* Input */}
          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
            <Search className="size-3.5 shrink-0 text-subtle-foreground" />
            <input
              ref={inputRef}
              id="command-palette-input"
              role="combobox"
              aria-label="Search workspaces"
              aria-expanded={!isEmpty}
              aria-controls="command-palette-list"
              aria-activedescendant={selected >= 0 ? `cp-opt-${selected}` : undefined}
              aria-autocomplete="list"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Search workspaces…"
              className="flex-1 bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-subtle-foreground"
            />
            <kbd className="rounded border border-border px-1.5 font-mono text-micro text-subtle-foreground">
              ESC
            </kbd>
          </div>

          {/* Results */}
          {isEmpty ? (
            <EmptyState title={`No matches for "${query.trim()}"`} className="px-4 py-6 text-center" />
          ) : (
            <ul ref={listRef} id="command-palette-list" className="max-h-[min(24rem,60vh)] overflow-y-auto overscroll-contain scroll-py-2 py-2" role="listbox" aria-label="Results">
              {sections.map((section, si) => {
                if (section.items.length === 0) return null;
                const hasLaterSection = sections.slice(si + 1).some((later) => later.items.length > 0);
                return (
                  <Fragment key={section.key}>
                    <CommandPaletteSectionHeader label={section.label} />
                    {section.items.map((item, offset) => renderItem(item, sectionStarts[si] + offset))}
                    {hasLaterSection && <CommandPaletteDivider />}
                  </Fragment>
                );
              })}
            </ul>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
