import { useEffect, useRef, useState } from "react";
import { Search, Server, Plus, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { StatusDot } from "@/components/atoms/StatusDot";
import { useWorkspaces } from "@/store/workspaces";
import type { AgentId } from "@/lib/agents";

type Props = {
  open: boolean;
  onClose: () => void;
  onSelectWorkspace: (id: string) => void;
  onNewWorkspace: () => void;
};

type WorkspaceItem = { kind: "workspace"; id: string; name: string; folder: string; remoteHost?: string; running: boolean };
type GhostItem = { kind: "ghost"; id: string; name: string; folder: string; remoteHost?: string; agentId: string };
type ActionItem = { kind: "action"; id: string; label: string; hint: string; onSelect: () => void };
type Item = WorkspaceItem | GhostItem | ActionItem;

export function CommandPalette({ open, onClose, onSelectWorkspace, onNewWorkspace }: Props) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useWorkspaces((s) => s.layouts);
  const history = useWorkspaces((s) => s.history);
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);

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

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const item = listRef.current?.querySelector(`[data-index="${activeIndex}"]`) as HTMLElement | undefined;
    item?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) return null;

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
      name: w.name,
      folder: w.folder,
      remoteHost: w.remoteHost,
      running: !!layouts[w.id],
    }));

  // Ghost items: history entries not currently in workspaces
  const ghostItems: Item[] = history
    .filter((h) => !liveIds.has(h.id) && (!q || h.name.toLowerCase().includes(q) || h.folder.toLowerCase().includes(q)))
    .map((h) => ({
      kind: "ghost",
      id: h.id,
      name: h.name,
      folder: h.folder,
      remoteHost: h.remoteHost,
      agentId: h.agentId,
    }));

  const actionItems: Item[] = !q || "new workspace".includes(q)
    ? [{ kind: "action", id: "new", label: "New workspace", hint: "Ctrl+Shift+N", onSelect: () => { onNewWorkspace(); onClose(); } }]
    : [];

  const items: Item[] = [...wsItems, ...ghostItems, ...actionItems];
  const selected = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1;

  function activate(i: number) {
    const item = items[i];
    if (!item) return;
    if (item.kind === "workspace") { onSelectWorkspace(item.id); onClose(); }
    else if (item.kind === "ghost") {
      const ghost = item as GhostItem;
      create({ name: ghost.name, folder: ghost.folder, agentId: ghost.agentId as AgentId, remoteHost: ghost.remoteHost })
        .then((id) => { openWorkspace(id); onClose(); });
    }
    else item.onSelect();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setActiveIndex((i) => Math.min(i + 1, items.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIndex((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") activate(selected);
    else if (e.key === "Escape") onClose();
  }

  const showGhostDivider = (wsItems.length > 0 || ghostItems.length > 0) && ghostItems.length > 0 && wsItems.length > 0;
  const showActionDivider = (wsItems.length > 0 || ghostItems.length > 0) && actionItems.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[18vh]"
      style={{ background: "oklch(0 0 0 / 60%)", backdropFilter: "blur(2px)" }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-lg border border-border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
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
        {items.length === 0 ? (
          <p className="px-4 py-6 text-center font-mono text-[10px] text-muted-foreground/30">
            No workspaces found.
          </p>
        ) : (
          <ul ref={listRef} className="max-h-72 overflow-y-auto py-1" role="listbox" aria-label="Workspaces">
            {wsItems.map((item, i) => {
              const ws = item as WorkspaceItem;
              const isActive = i === selected;
              return (
                <li key={ws.id} role="option" aria-selected={isActive} data-index={i}>
                  <button
                    type="button"
                    onClick={() => { onSelectWorkspace(ws.id); onClose(); }}
                    onMouseEnter={() => setActiveIndex(i)}
                    className={cn(
                      "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors",
                      isActive ? "bg-muted/50" : "hover:bg-muted/20",
                    )}
                  >
                    <StatusDot status={ws.running ? "running" : "idle"} />
                    <span className="min-w-0 flex-1">
                      <span
                        className="block truncate font-mono text-sm font-medium"
                        style={{ color: isActive ? "var(--amber)" : undefined }}
                      >
                        {ws.name}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-muted-foreground/40">
                        {ws.folder}
                      </span>
                    </span>
                    {ws.remoteHost && (
                      <span title={ws.remoteHost}>
                        <Server className="size-3 shrink-0 text-muted-foreground/30" />
                      </span>
                    )}
                  </button>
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
              const i = wsItems.length + offset;
              const isActive = i === selected;
              return (
                <li key={ghost.id} role="option" aria-selected={isActive} data-index={i}>
                  <button
                    type="button"
                    onClick={() => {
                      create({ name: ghost.name, folder: ghost.folder, agentId: ghost.agentId as AgentId, remoteHost: ghost.remoteHost })
                        .then((id) => { openWorkspace(id); onClose(); });
                    }}
                    onMouseEnter={() => setActiveIndex(i)}
                    className={cn(
                      "flex w-full items-center gap-3 px-4 py-2.5 text-left opacity-60 transition-colors",
                      isActive ? "bg-muted/50 opacity-100" : "hover:bg-muted/20 hover:opacity-80",
                    )}
                  >
                    <Clock className="size-3 shrink-0 text-muted-foreground/40" />
                    <span className="min-w-0 flex-1">
                      <span
                        className="block truncate font-mono text-sm font-medium"
                        style={{ color: isActive ? "var(--amber)" : undefined }}
                      >
                        {ghost.name}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-muted-foreground/40">
                        {ghost.folder}
                      </span>
                    </span>
                    {ghost.remoteHost && (
                      <span title={ghost.remoteHost}>
                        <Server className="size-3 shrink-0 text-muted-foreground/30" />
                      </span>
                    )}
                  </button>
                </li>
              );
            })}

            {showActionDivider && <li className="mx-4 my-1 h-px bg-border/60" role="separator" />}

            {actionItems.map((item, offset) => {
              const act = item as ActionItem;
              const i = wsItems.length + ghostItems.length + offset;
              const isActive = i === selected;
              return (
                <li key={act.id} role="option" aria-selected={isActive} data-index={i}>
                  <button
                    type="button"
                    onClick={act.onSelect}
                    onMouseEnter={() => setActiveIndex(i)}
                    className={cn(
                      "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors",
                      isActive ? "bg-muted/50" : "hover:bg-muted/20",
                    )}
                  >
                    <Plus className="size-3 shrink-0 text-muted-foreground/40" />
                    <span
                      className="flex-1 font-mono text-sm"
                      style={{ color: isActive ? "var(--amber)" : undefined }}
                    >
                      {act.label}
                    </span>
                    <kbd className="rounded border border-border px-1.5 font-mono text-[9px] text-muted-foreground/30">
                      {act.hint}
                    </kbd>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
