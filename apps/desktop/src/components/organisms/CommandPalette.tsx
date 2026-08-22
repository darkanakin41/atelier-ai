import { useEffect, useRef, useState } from "react";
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

  const q = query.trim().toLowerCase();

  const liveIds = new Set(workspaces.map((w) => w.id));

  // Only shown for an empty query — falls back to the existing filtered
  // command list once the user starts typing.
  const mruItems: Item[] = q
    ? []
    : mruEntries
        .filter((e) => liveIds.has(e.workspaceId))
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, MRU_VISIBLE_LIMIT)
        .map((e) => ({
          kind: "mru",
          id: `${e.workspaceId}:${e.sessionId}`,
          workspaceId: e.workspaceId,
          sessionId: e.sessionId,
          workspaceName: e.workspaceName,
          sessionKind: e.sessionKind,
          sessionName: e.sessionName,
          timestamp: e.timestamp,
        }));

  const nameMatchIndices = new Map<string, number[]>();

  // Pure fuzzy-scoring of `items` by name and folder — returns each item's
  // matched name-character indices alongside its score rather than mutating
  // anything, so callers decide how (and whether) to record them.
  function scoreByNameAndFolder<T>(
    items: T[],
    getName: (item: T) => string,
    getFolder: (item: T) => string,
  ): { item: T; score: number; nameMatchIndices: number[] }[] {
    return items
      .map((item) => {
        const nameMatch = fuzzyMatch(getName(item), query);
        const folderMatch = fuzzyMatch(getFolder(item), query);
        if (!nameMatch && !folderMatch) return null;
        return { item, score: Math.max(nameMatch?.score ?? 0, folderMatch?.score ?? 0), nameMatchIndices: nameMatch?.indices ?? [] };
      })
      .filter((x): x is { item: T; score: number; nameMatchIndices: number[] } => x !== null);
  }

  // Sort active workspaces by fuzzy-match score, tiebreaking on
  // most-recently-opened using history order (or plain recency when the
  // query is empty and every score ties at 0).
  const historyOrder = new Map(history.map((h, i) => [h.id, i]));
  const wsItems: Item[] = scoreByNameAndFolder(workspaces, (w) => w.name, (w) => w.folder)
    .sort((a, b) => b.score - a.score || (historyOrder.get(a.item.id) ?? Infinity) - (historyOrder.get(b.item.id) ?? Infinity))
    .map(({ item: w, nameMatchIndices: indices }) => {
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

  // Ghost items: workbench history entries not currently in workspaces
  const ghostItems: Item[] = scoreByNameAndFolder(
    history.filter((h) => !liveIds.has(h.id)),
    (h) => h.name,
    (h) => h.folder,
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

  const items: Item[] = [...mruItems, ...wsItems, ...ghostItems, ...actionItems];
  const selected = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1;

  const [mruStart, wsStart, ghostStart, actionStart] = groupOffsets([
    mruItems.length,
    wsItems.length,
    ghostItems.length,
    actionItems.length,
  ]);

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

  const showMruDivider = mruItems.length > 0 && (wsItems.length > 0 || ghostItems.length > 0 || actionItems.length > 0);
  const showGhostDivider = (wsItems.length > 0 || ghostItems.length > 0) && ghostItems.length > 0 && wsItems.length > 0;
  const showActionDivider = (wsItems.length > 0 || ghostItems.length > 0) && actionItems.length > 0;
  const isEmpty = items.length === 0;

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
              {mruItems.length > 0 && <CommandPaletteSectionHeader label="Recent sessions" />}

              {mruItems.map((item, offset) => {
                const mru = item as MruItem;
                const i = mruStart + offset;
                const isActive = i === selected;
                return (
                  <CommandPaletteOptionRow key={mru.id} id={`cp-opt-${i}`} isActive={isActive} index={i}>
                    <CommandPaletteMruItem
                      item={mru}
                      isActive={isActive}
                      onActivate={() => { jumpToSession(mru.workspaceId, mru.sessionId); onClose(); }}
                      onHover={() => setActiveIndex(i)}
                    />
                  </CommandPaletteOptionRow>
                );
              })}

              {showMruDivider && <CommandPaletteDivider />}

              {wsItems.length > 0 && <CommandPaletteSectionHeader label="Workspaces" />}

              {wsItems.map((item, offset) => {
                const ws = item as WorkspaceItem;
                const i = wsStart + offset;
                const isActive = i === selected;
                return (
                  <CommandPaletteOptionRow key={ws.id} id={`cp-opt-${i}`} isActive={isActive} index={i}>
                    <CommandPaletteWorkspaceItem
                      item={ws}
                      isActive={isActive}
                      matchIndices={nameMatchIndices.get(`ws:${ws.id}`) ?? []}
                      onActivate={() => { onSelectWorkspace(ws.id); onClose(); }}
                      onHover={() => setActiveIndex(i)}
                    />
                  </CommandPaletteOptionRow>
                );
              })}

              {showGhostDivider && <CommandPaletteDivider />}

              {ghostItems.length > 0 && <CommandPaletteSectionHeader label="Recent" />}

              {ghostItems.map((item, offset) => {
                const ghost = item as GhostItem;
                const i = ghostStart + offset;
                const isActive = i === selected;
                return (
                  <CommandPaletteOptionRow key={ghost.id} id={`cp-opt-${i}`} isActive={isActive} index={i}>
                    <CommandPaletteGhostItem
                      item={ghost}
                      isActive={isActive}
                      matchIndices={nameMatchIndices.get(`ghost:${ghost.id}`) ?? []}
                      onActivate={() => void openGhost(ghost)}
                      onHover={() => setActiveIndex(i)}
                    />
                  </CommandPaletteOptionRow>
                );
              })}

              {showActionDivider && <CommandPaletteDivider />}

              {actionItems.length > 0 && <CommandPaletteSectionHeader label="Actions" />}

              {actionItems.map((item, offset) => {
                const act = item as ActionItem;
                const i = actionStart + offset;
                const isActive = i === selected;
                return (
                  <CommandPaletteOptionRow key={act.id} id={`cp-opt-${i}`} isActive={isActive} index={i}>
                    <CommandPaletteActionItem
                      item={act}
                      isActive={isActive}
                      matchIndices={nameMatchIndices.get(`action:${act.id}`) ?? []}
                      onHover={() => setActiveIndex(i)}
                    />
                  </CommandPaletteOptionRow>
                );
              })}
            </ul>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
