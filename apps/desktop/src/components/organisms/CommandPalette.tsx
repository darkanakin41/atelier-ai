import { useEffect, useRef, useState } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Search } from "lucide-react";
import { EmptyState } from "@/components/atoms/EmptyState";
import { CommandPaletteWorkspaceItem, type WorkspaceItem } from "@/components/molecules/CommandPaletteWorkspaceItem";
import { CommandPaletteGhostItem } from "@/components/molecules/CommandPaletteGhostItem";
import { CommandPaletteActionItem } from "@/components/molecules/CommandPaletteActionItem";
import { CommandPaletteOutputItem, type OutputItem } from "@/components/molecules/CommandPaletteOutputItem";
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from "@/components/ui/dialog";
import { useWorkspaces } from "@/store/workspaces";
import { useBackend } from "@/store/backend";
import { findLeaf } from "@/lib/paneTree";
import type { AgentId } from "@/lib/agents";
import type { SessionSearchResult } from "@atelier/shared";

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
type ActionItem = { kind: "action"; id: string; label: string; hint: string; onSelect: () => void };
type Item = WorkspaceItem | GhostItem | ActionItem | OutputItem;

const OUTPUT_QUERY_MIN_LENGTH = 3;
const OUTPUT_QUERY_DEBOUNCE_MS = 250;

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
  const online = useBackend((s) => s.online);
  const client = useBackend((s) => s.client);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [outputResults, setOutputResults] = useState<SessionSearchResult[]>([]);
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
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      client
        .searchSessionOutput(query.trim())
        .then((results) => {
          if (!cancelled) setOutputResults(results);
        })
        .catch(() => {
          if (!cancelled) setOutputResults([]);
        });
    }, OUTPUT_QUERY_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, online, open, client]);

  const q = query.toLowerCase();

  const liveIds = new Set(workspaces.map((w) => w.id));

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

  const mkAction = (id: string, label: string, hint: string, fn: () => void): ActionItem => ({
    kind: "action",
    id,
    label,
    hint,
    onSelect: () => { fn(); onClose(); },
  });

  const allActions: ActionItem[] = [
    mkAction("settings", "Open Settings", "", onOpenSettings),
    mkAction("new", "New workspace", "Ctrl+Shift+N", onNewWorkspace),
    ...(sessionActionsEnabled
      ? [
          mkAction("new-terminal", "New terminal", "Ctrl+Shift+S", onNewTerminalSession),
          mkAction("new-agent-session", "New agent session", "Ctrl+Shift+T", onNewAgentSession),
        ]
      : []),
    ...(sessionActionsEnabled && hasFocusedSession
      ? [
          mkAction("split-horizontal", "Split pane right", "Ctrl+Alt+→", onSplitHorizontal),
          mkAction("split-vertical", "Split pane down", "Ctrl+Alt+↓", onSplitVertical),
          mkAction("close-pane", "Close focused pane", "", onCloseFocusedPane),
        ]
      : []),
    mkAction("shortcuts", "Show Keyboard Shortcuts", "?", onShowShortcuts),
  ];
  const actionItems: Item[] = allActions.filter((a) => !q || a.label.toLowerCase().includes(q));

  const items: Item[] = [...wsItems, ...ghostItems, ...outputItems, ...actionItems];
  const selected = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1;

  // Starting flat-index of each section in `items`, computed once so the
  // per-section `.map()` calls below stay in sync with the `items` array.
  const ghostStart = wsItems.length;
  const outputStart = ghostStart + ghostItems.length;
  const actionStart = outputStart + outputItems.length;

  function activate(i: number) {
    const item = items[i];
    if (!item) return;
    if (item.kind === "workspace") { onSelectWorkspace(item.id); onClose(); }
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

  const showGhostDivider = (wsItems.length > 0 || ghostItems.length > 0) && ghostItems.length > 0 && wsItems.length > 0;
  const showOutputSection = query.trim().length >= OUTPUT_QUERY_MIN_LENGTH && (!online || outputItems.length > 0);
  const showOutputDivider = (wsItems.length > 0 || ghostItems.length > 0) && showOutputSection;
  const showActionDivider = (wsItems.length > 0 || ghostItems.length > 0 || showOutputSection) && actionItems.length > 0;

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
          {items.length === 0 && !showOutputSection ? (
            <EmptyState title="No workspaces found." className="px-4 py-6 text-center" />
          ) : (
            <ul ref={listRef} className="max-h-72 overflow-y-auto py-1" role="listbox" aria-label="Workspaces">
              {wsItems.map((item, i) => {
                const ws = item as WorkspaceItem;
                const isActive = i === selected;
                return (
                  <li key={ws.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteWorkspaceItem
                      item={ws}
                      isActive={isActive}
                      onActivate={() => { onSelectWorkspace(ws.id); onClose(); }}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}

              {showGhostDivider && <li className="mx-4 my-1 h-px bg-border/60" role="separator" />}

              {ghostItems.length > 0 && (
                <li className="px-4 pb-1 pt-1.5">
                  <span className="font-mono text-[9px] font-medium tracking-[0.15em] uppercase text-muted-foreground/30">
                    Recent
                  </span>
                </li>
              )}

              {ghostItems.map((item, offset) => {
                const ghost = item as GhostItem;
                const i = ghostStart + offset;
                const isActive = i === selected;
                return (
                  <li key={ghost.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteGhostItem
                      item={ghost}
                      isActive={isActive}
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

              {showOutputSection && (
                <li className="px-4 pb-1 pt-1.5">
                  <span className="font-mono text-[9px] font-medium tracking-[0.15em] uppercase text-muted-foreground/30">
                    Session output
                  </span>
                </li>
              )}

              {showOutputSection && !online && (
                <li className="px-4 py-2 font-mono text-[10px] text-muted-foreground/40">
                  Configure a backend to search session output
                </li>
              )}

              {online && outputItems.map((item, offset) => {
                const out = item as OutputItem;
                const i = outputStart + offset;
                const isActive = i === selected;
                return (
                  <li key={out.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteOutputItem
                      item={out}
                      isActive={isActive}
                      onActivate={() => activate(i)}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}

              {showActionDivider && <li className="mx-4 my-1 h-px bg-border/60" role="separator" />}

              {actionItems.length > 0 && (
                <li className="px-4 pb-1 pt-1.5">
                  <span className="font-mono text-[9px] font-medium tracking-[0.15em] uppercase text-muted-foreground/30">
                    Actions
                  </span>
                </li>
              )}

              {actionItems.map((item, offset) => {
                const act = item as ActionItem;
                const i = actionStart + offset;
                const isActive = i === selected;
                return (
                  <li key={act.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteActionItem
                      item={act}
                      isActive={isActive}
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
