import { useEffect, useRef, useState } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Search, Settings, Plus, SquareTerminal, Bot, SplitSquareHorizontal, SplitSquareVertical, X, CircleHelp } from "lucide-react";
import { EmptyState } from "@/components/atoms/EmptyState";
import { CommandPaletteWorkspaceItem, type WorkspaceItem } from "@/components/molecules/CommandPaletteWorkspaceItem";
import { CommandPaletteGhostItem } from "@/components/molecules/CommandPaletteGhostItem";
import { CommandPaletteActionItem } from "@/components/molecules/CommandPaletteActionItem";
import { CommandPaletteOutputItem, type OutputItem } from "@/components/molecules/CommandPaletteOutputItem";
import { CommandPaletteOutputSkeletonItem } from "@/components/molecules/CommandPaletteOutputSkeletonItem";
import { CommandPaletteSectionHeader } from "@/components/molecules/CommandPaletteSectionHeader";
import { CommandPaletteMruItem, type MruItem } from "@/components/molecules/CommandPaletteMruItem";
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from "@/components/ui/dialog";
import { useWorkspaces } from "@/store/workspaces";
import { useSessionMru } from "@/store/sessionMru";
import { useBackend } from "@/store/backend";
import { useCommandPaletteStore } from "@/store/commandPalette";
import { findLeaf } from "@/lib/paneTree";
import type { AgentId } from "@/lib/agents";
import type { SessionSearchResult } from "@atelier/shared";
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
};

type GhostItem = { kind: "ghost"; id: string; name: string; folder: string; remoteHost?: string; agentId: string };
type ActionItem = { kind: "action"; id: string; label: string; hint: string; icon: LucideIcon; onSelect: () => void };
type Item = WorkspaceItem | GhostItem | ActionItem | OutputItem | MruItem;

const OUTPUT_QUERY_MIN_LENGTH = 3;
const OUTPUT_QUERY_DEBOUNCE_MS = 250;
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
}: Props) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useWorkspaces((s) => s.layouts);
  const history = useWorkspaces((s) => s.history);
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);
  const jumpToSession = useWorkspaces((s) => s.jumpToSession);
  const mruEntries = useSessionMru((s) => s.entries);
  const online = useBackend((s) => s.online);
  const client = useBackend((s) => s.client);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [outputResults, setOutputResults] = useState<SessionSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      setOutputResults([]);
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

  // Debounced backend search for session-output matches — only runs while the
  // palette is open, the backend is online, and the query clears a minimum
  // length (avoids firing a request per keystroke or while offline).
  useEffect(() => {
    if (!open || !online || query.trim().length < OUTPUT_QUERY_MIN_LENGTH) {
      setOutputResults([]);
      setIsSearching(false);
      return;
    }
    let cancelled = false;
    setIsSearching(true);
    setOutputResults([]);
    const timer = setTimeout(() => {
      client
        .searchSessionOutput(query.trim())
        .then((results) => {
          if (!cancelled) setOutputResults(results);
        })
        .catch(() => {
          if (!cancelled) setOutputResults([]);
        })
        .finally(() => {
          if (!cancelled) setIsSearching(false);
        });
    }, OUTPUT_QUERY_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, online, open, client]);

  const q = query.toLowerCase();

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

  // Sort active workspaces by most-recently-opened using history order
  const historyOrder = new Map(history.map((h, i) => [h.id, i]));
  const wsItems: Item[] = workspaces
    .filter((w) => !q || w.name.toLowerCase().includes(q) || w.folder.toLowerCase().includes(q))
    .sort((a, b) => (historyOrder.get(a.id) ?? Infinity) - (historyOrder.get(b.id) ?? Infinity))
    .map((w) => ({
      kind: "workspace",
      id: w.id,
      type: w.type,
      name: w.name,
      folder: w.folder,
      remoteHost: w.remoteHost,
      running: !!layouts[w.id],
    }));

  // Ghost items: workbench history entries not currently in workspaces (boards can't be re-created from history)
  const ghostItems: Item[] = history
    .filter((h) => h.type !== "board" && !liveIds.has(h.id) && (!q || h.name.toLowerCase().includes(q) || h.folder.toLowerCase().includes(q)))
    .map((h) => ({
      kind: "ghost",
      id: h.id,
      name: h.name,
      folder: h.folder,
      remoteHost: h.remoteHost,
      agentId: h.agentId,
    }));

  // Only sessions with a currently-open pane are navigable — there's no
  // historical-transcript viewer, so a match on a closed session would have
  // nowhere to jump to.
  const outputItems: Item[] = outputResults.flatMap((r) => {
    const leaf = findLeaf(layouts[r.workspaceId]?.root ?? null, r.sessionId);
    const ws = workspaces.find((w) => w.id === r.workspaceId);
    if (!leaf || !ws) return [];
    return [{
      kind: "output" as const,
      id: `${r.workspaceId}:${r.sessionId}`,
      sessionId: r.sessionId,
      workspaceId: r.workspaceId,
      workspaceName: ws.name,
      snippet: r.snippet,
    }];
  });

  const mkAction = (id: string, label: string, hint: string, icon: LucideIcon, fn: () => void): ActionItem => ({
    kind: "action",
    id,
    label,
    hint,
    icon,
    onSelect: () => { fn(); onClose(); },
  });

  const allActions: ActionItem[] = [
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
  ];
  const actionItems: Item[] = allActions.filter((a) => !q || a.label.toLowerCase().includes(q));

  const items: Item[] = [...mruItems, ...wsItems, ...ghostItems, ...outputItems, ...actionItems];
  const selected = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1;

  const [mruStart, wsStart, ghostStart, outputStart, actionStart] = groupOffsets([
    mruItems.length,
    wsItems.length,
    ghostItems.length,
    outputItems.length,
    actionItems.length,
  ]);

  function activate(i: number) {
    const item = items[i];
    if (!item) return;
    if (item.kind === "mru") { jumpToSession(item.workspaceId, item.sessionId); onClose(); }
    else if (item.kind === "workspace") { onSelectWorkspace(item.id); onClose(); }
    else if (item.kind === "ghost") {
      const ghost = item as GhostItem;
      create({ name: ghost.name, folder: ghost.folder, agentId: ghost.agentId as AgentId, remoteHost: ghost.remoteHost })
        .then((id) => { openWorkspace(id); onClose(); });
    }
    else if (item.kind === "output") {
      onSelectWorkspace(item.workspaceId);
      useWorkspaces.getState().focusSession(item.workspaceId, item.sessionId);
      onClose();
    }
    else item.onSelect();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setActiveIndex((i) => Math.min(i + 1, items.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIndex((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") activate(selected);
  }

  const showMruDivider = mruItems.length > 0 && (wsItems.length > 0 || ghostItems.length > 0 || actionItems.length > 0);
  const showGhostDivider = (wsItems.length > 0 || ghostItems.length > 0) && ghostItems.length > 0 && wsItems.length > 0;
  const showOutputSection = query.trim().length >= OUTPUT_QUERY_MIN_LENGTH && (!online || isSearching || outputItems.length > 0);
  const showOutputDivider = (wsItems.length > 0 || ghostItems.length > 0) && showOutputSection;
  const showActionDivider = (wsItems.length > 0 || ghostItems.length > 0 || showOutputSection) && actionItems.length > 0;
  const isEmpty = items.length === 0 && !showOutputSection;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogPortal>
        <DialogOverlay
          onClick={onClose}
          style={{ background: "oklch(0 0 0 / 60%)", backdropFilter: "blur(2px)" }}
        />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          className="fixed left-1/2 top-[18vh] z-50 w-full max-w-lg -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-card shadow-2xl outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
        >
          <DialogTitle className="sr-only">Command Palette</DialogTitle>
          {/* Input */}
          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
            <Search className="size-3.5 shrink-0 text-muted-foreground/40" />
            <input
              ref={inputRef}
              id="command-palette-input"
              aria-label="Search workspaces"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Search workspaces…"
              className="flex-1 bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground/30"
            />
            <kbd className="rounded border border-border px-1.5 font-mono text-[9px] text-muted-foreground/30">
              ESC
            </kbd>
          </div>

          {/* Results */}
          {isEmpty ? (
            <EmptyState title={`No matches for "${query.trim()}"`} className="px-4 py-6 text-center" />
          ) : (
            <ul ref={listRef} className="max-h-72 overflow-y-auto py-1" role="listbox" aria-label="Workspaces">
              {mruItems.length > 0 && <CommandPaletteSectionHeader label="Recent sessions" />}

              {mruItems.map((item, offset) => {
                const mru = item as MruItem;
                const i = mruStart + offset;
                const isActive = i === selected;
                return (
                  <li key={mru.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteMruItem
                      item={mru}
                      isActive={isActive}
                      onActivate={() => { jumpToSession(mru.workspaceId, mru.sessionId); onClose(); }}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}

              {showMruDivider && <li className="mx-4 my-1 h-px bg-border/60" role="separator" />}

              {wsItems.length > 0 && <CommandPaletteSectionHeader label="Workspaces" />}

              {wsItems.map((item, offset) => {
                const ws = item as WorkspaceItem;
                const i = wsStart + offset;
                const isActive = i === selected;
                return (
                  <li key={ws.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteWorkspaceItem
                      item={ws}
                      isActive={isActive}
                      query={query}
                      onActivate={() => { onSelectWorkspace(ws.id); onClose(); }}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}

              {showGhostDivider && <li className="mx-4 my-1 h-px bg-border/60" role="separator" />}

              {ghostItems.length > 0 && <CommandPaletteSectionHeader label="Recent" />}

              {ghostItems.map((item, offset) => {
                const ghost = item as GhostItem;
                const i = ghostStart + offset;
                const isActive = i === selected;
                return (
                  <li key={ghost.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteGhostItem
                      item={ghost}
                      isActive={isActive}
                      query={query}
                      onActivate={() => {
                        create({ name: ghost.name, folder: ghost.folder, agentId: ghost.agentId as AgentId, remoteHost: ghost.remoteHost })
                          .then((id) => { openWorkspace(id); onClose(); });
                      }}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}

              {showOutputDivider && <li className="mx-4 my-1 h-px bg-border/60" role="separator" />}

              {showOutputSection && <CommandPaletteSectionHeader label="Session output" />}

              {showOutputSection && !online && (
                <li className="px-4 py-2 font-mono text-[10px] text-muted-foreground/40">
                  Configure a backend to search session output
                </li>
              )}

              {online && isSearching && (
                <>
                  <li aria-hidden="true"><CommandPaletteOutputSkeletonItem /></li>
                  <li aria-hidden="true"><CommandPaletteOutputSkeletonItem /></li>
                </>
              )}

              {online && !isSearching && outputItems.map((item, offset) => {
                const out = item as OutputItem;
                const i = outputStart + offset;
                const isActive = i === selected;
                return (
                  <li key={out.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteOutputItem
                      item={out}
                      isActive={isActive}
                      query={query}
                      onActivate={() => activate(i)}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}

              {showActionDivider && <li className="mx-4 my-1 h-px bg-border/60" role="separator" />}

              {actionItems.length > 0 && <CommandPaletteSectionHeader label="Actions" />}

              {actionItems.map((item, offset) => {
                const act = item as ActionItem;
                const i = actionStart + offset;
                const isActive = i === selected;
                return (
                  <li key={act.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteActionItem
                      item={act}
                      isActive={isActive}
                      query={query}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
