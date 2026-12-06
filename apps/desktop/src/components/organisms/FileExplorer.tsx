import { useCallback, useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Clock, Copy, Eye, EyeOff, Folder, FolderOpen, GitCompare, Search, TerminalSquare } from "lucide-react";
import { parseError } from "@/lib/error";
import { getFileIcon } from "@/lib/fileIcons";
import { FILE_DRAG_MIME } from "@/lib/terminalInput";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { fetchDirEntries, type FsEntry } from "@/lib/workspaceFiles";
import { useSettings } from "@/store/settings";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { CONSOLE_ROW_TEXT } from "@/lib/consoleStyles";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { GitStatusChip } from "@/components/atoms/GitStatusChip";
import { IconButton } from "@/components/atoms/IconButton";
import { JetBrainsIcon } from "@/components/atoms/JetBrainsIcon";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { LoadingState } from "@/components/atoms/LoadingState";
import { EmptyState } from "@/components/atoms/EmptyState";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { RowContextMenu } from "@/components/molecules/RowContextMenu";

type RecentFile = { name: string; path: string };

type ListItem =
  | { kind: "recent-header" }
  | { kind: "recent"; file: RecentFile }
  | { kind: "separator" }
  | { kind: "dir"; entry: FsEntry; path: string[]; depth: number }
  | { kind: "file"; entry: FsEntry; path: string[]; depth: number }
  | { kind: "dir-loading"; path: string[]; depth: number }
  | { kind: "dir-error"; path: string[]; depth: number; message: string }
  | { kind: "dir-empty"; path: string[]; depth: number; filtered: boolean };

const ITEM_HEIGHT: Record<ListItem["kind"], number> = {
  "recent-header": 20,
  recent: 32,
  separator: 9,
  dir: 32,
  file: 32,
  "dir-loading": 24,
  "dir-error": 24,
  "dir-empty": 24,
};
// The root's own empty state is a full EmptyState block, not a tree row.
const ROOT_EMPTY_HEIGHT = 140;

function absolutePath(folder: string, path: string[]): string {
  return path.length === 0 ? folder : `${folder}/${path.join("/")}`;
}

// Gives every row a content-derived identity (rather than its index) so
// @tanstack/react-virtual's measurement cache invalidates when a row's kind
// changes at the same index — e.g. a "dir-loading" placeholder resolving to
// a single child keeps the row count identical but not its height.
function rowKey(item: ListItem): string {
  switch (item.kind) {
    case "recent-header":
      return "recent-header";
    case "separator":
      return "separator";
    case "recent":
      return `recent:${item.file.path}`;
    case "dir":
    case "file":
    case "dir-loading":
    case "dir-error":
    case "dir-empty":
      return `${item.kind}:${item.path.join("/")}`;
  }
}

function rowIndent(depth: number): React.CSSProperties {
  return { paddingLeft: 16 + depth * 14 };
}

// Only these kinds are ever a tab stop / treeitem — loading, error, and
// empty placeholders are display-only.
function isInteractive(item: ListItem): boolean {
  return item.kind === "recent" || item.kind === "dir" || item.kind === "file";
}

type Props = {
  folder: string;
  remoteHost?: string;
  onFileSelect?: (file: { name: string; path: string }) => void;
  selectedPath?: string;
  gitStatus?: Record<string, string>;
  recentFiles?: RecentFile[];
  onShowDiff?: (path: string) => void;
  onOpenInJetBrains?: (path: string) => void;
  onInsertIntoTerminal?: (path: string) => void;
};

export function FileExplorer({
  folder,
  remoteHost,
  onFileSelect,
  selectedPath,
  gitStatus,
  recentFiles,
  onShowDiff,
  onOpenInJetBrains,
  onInsertIntoTerminal,
}: Props) {
  const [childrenByPath, setChildrenByPath] = useState<Map<string, FsEntry[]>>(() => new Map());
  const [errorByPath, setErrorByPath] = useState<Map<string, string>>(() => new Map());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [showIgnored, setShowIgnored] = useState(false);
  const [filter, setFilter] = useState("");
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);
  const recentFilesCollapsed = useSettings((s) => s.layout.recentFilesCollapsed);
  const updateLayout = useSettings((s) => s.updateLayout);
  const toggleRecentCollapsed = useCallback(
    () => void updateLayout({ recentFilesCollapsed: !useSettings.getState().layout.recentFilesCollapsed }),
    [updateLayout],
  );
  const parentRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  // Tracked by the row's own content-derived identity (rowKey), not its
  // positional index — a reshape (expand/collapse/filter) can leave the same
  // index occupied by a different row, which would otherwise hand the tab
  // stop to an unrelated file.
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const requestIdByPath = useRef<Map<string, number>>(new Map());
  // Tracks which paths have a fetch in flight, so a hover-prefetch (below)
  // doesn't fire a duplicate SSH round-trip for a directory that's already
  // being loaded (e.g. hover, then a quick click before it resolves).
  const fetchingRef = useRef<Set<string>>(new Set());
  // Debounced hover/focus intent per row: one independent timer per path,
  // not a single debounced value — useDebouncedValue debounces one value at
  // a time, but many rows can be hovered/left in quick succession here, each
  // needing its own pending-or-not timer keyed by path.
  const hoverTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Narrowing the view by name shouldn't strand the user on a filtered-away
  // listing from a previous folder/remote host.
  useEffect(() => {
    setFilter("");
  }, [folder, remoteHost]);

  const fetchDir = useCallback((path: string[]) => {
    const key = path.join("/");
    const reqId = (requestIdByPath.current.get(key) ?? 0) + 1;
    requestIdByPath.current.set(key, reqId);
    fetchingRef.current.add(key);

    setErrorByPath((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Map(prev);
      next.delete(key);
      return next;
    });

    fetchDirEntries(absolutePath(folder, path), showIgnored, remoteHost)
      .then((entries) => {
        if (requestIdByPath.current.get(key) !== reqId) return;
        fetchingRef.current.delete(key);
        setChildrenByPath((prev) => new Map(prev).set(key, entries));
      })
      .catch((e) => {
        if (requestIdByPath.current.get(key) !== reqId) return;
        fetchingRef.current.delete(key);
        setErrorByPath((prev) => new Map(prev).set(key, parseError(e)));
      });
  }, [folder, remoteHost, showIgnored]);

  // Prefetches a collapsed, not-yet-cached directory's children on row
  // hover/focus (#410) so they're already loaded by the time the user clicks
  // to expand — the main win is hiding SSH round-trip latency on remote
  // workspaces. Debounced so a fast mouse sweep across many rows doesn't
  // fire a request per row it merely passed over.
  const PREFETCH_DELAY_MS = 200;

  const schedulePrefetch = (path: string[]) => {
    const key = path.join("/");
    if (childrenByPath.has(key) || fetchingRef.current.has(key) || hoverTimersRef.current.has(key)) return;
    const timer = setTimeout(() => {
      hoverTimersRef.current.delete(key);
      // Re-check on fire, not just at schedule time: the cursor may have
      // rested long enough to fire while an unrelated click already
      // expanded (and so fetched) this same directory in the meantime.
      if (!childrenByPath.has(key) && !fetchingRef.current.has(key)) fetchDir(path);
    }, PREFETCH_DELAY_MS);
    hoverTimersRef.current.set(key, timer);
  };

  const cancelPrefetch = (path: string[]) => {
    const key = path.join("/");
    const timer = hoverTimersRef.current.get(key);
    if (timer === undefined) return;
    clearTimeout(timer);
    hoverTimersRef.current.delete(key);
  };

  // Keyed on `fetchDir` (not `[]`) so a pending prefetch timer is cleared not
  // just on unmount but also on a folder/remoteHost/showIgnored switch —
  // otherwise a timer scheduled just before switching would fire ~200ms
  // later still holding the *previous* fetchDir closure, fetching the old
  // folder's directory and writing its result into the new folder's
  // childrenByPath under a colliding relative-path key (e.g. "src" existing
  // in both).
  useEffect(() => {
    const timers = hoverTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, [fetchDir]);

  // Kept in a ref (rather than a fetchDir dependency) so this effect only
  // re-fetches the root and re-expanded directories when the fetch inputs
  // actually change (folder/remoteHost/showIgnored, via fetchDir's own
  // identity) — not on every expand/collapse click.
  const expandedRef = useRef(expanded);
  useEffect(() => {
    expandedRef.current = expanded;
  }, [expanded]);

  useEffect(() => {
    setChildrenByPath(new Map());
    setErrorByPath(new Map());
    fetchDir([]);
    expandedRef.current.forEach((key) => fetchDir(key.split("/")));
  }, [fetchDir]);

  // Refetches on every expand (not just the first) so a directory reopened
  // later reflects files the agent has since written or removed — the old
  // single-level browser refetched on every navigation, and caching
  // indefinitely would be a regression for a tool built around live edits.
  const toggleDir = (path: string[]) => {
    const key = path.join("/");
    const isOpen = expanded.has(key);
    if (!isOpen) fetchDir(path);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (isOpen) next.delete(key); else next.add(key);
      return next;
    });
  };

  const expandAncestors = (path: string[]) => {
    for (let i = 1; i <= path.length; i++) fetchDir(path.slice(0, i));
    setExpanded((prev) => {
      const next = new Set(prev);
      for (let i = 1; i <= path.length; i++) next.add(path.slice(0, i).join("/"));
      return next;
    });
  };

  const jumpToPath = (path: string[]) => {
    if (path.length === 0) {
      parentRef.current?.scrollTo({ top: 0 });
      return;
    }
    expandAncestors(path);
    setScrollTarget(path.join("/"));
  };

  const q = filter.trim().toLowerCase();
  const showRecents = !q && recentFiles && recentFiles.length > 0;

  // The filter narrows each directory's own listing independently, rather
  // than searching the whole tree. Two exceptions keep that from producing
  // misleading rows: a directory the user has already expanded stays
  // visible even if its own name doesn't match (so filtered matches
  // underneath it stay reachable), and once a directory matches the filter
  // by name, filtering stops for its own children (`filterChildren`) — so
  // expanding a matched directory shows everything inside it instead of a
  // "No matches." row underneath the very thing that just matched.
  const buildRows = (path: string[], depth: number, filterChildren: boolean): ListItem[] => {
    const key = path.join("/");
    const entries = childrenByPath.get(key);
    if (entries === undefined) {
      const message = errorByPath.get(key);
      if (message) return [{ kind: "dir-error", path, depth, message }];
      return [{ kind: "dir-loading", path, depth }];
    }

    // A directory that's genuinely empty says so regardless of any active
    // filter — it was never filtering that hid its contents.
    if (entries.length === 0) return [{ kind: "dir-empty", path, depth, filtered: false }];

    const applyFilter = q.length > 0 && filterChildren;
    const isVisible = (e: FsEntry) =>
      e.name.toLowerCase().includes(q) || (e.is_dir && expanded.has(key ? `${key}/${e.name}` : e.name));
    const visibleEntries = applyFilter ? entries.filter(isVisible) : entries;

    if (visibleEntries.length === 0) {
      // A filtered-empty non-root directory would otherwise show a
      // misleading "No matches." beneath a row that's only visible
      // because an ancestor was expanded — only the root reports
      // filtered-empty explicitly.
      if (applyFilter && path.length > 0) return [];
      return [{ kind: "dir-empty", path, depth, filtered: applyFilter }];
    }

    const rows: ListItem[] = [];
    for (const entry of visibleEntries) {
      const entryPath = [...path, entry.name];
      const matchedByName = applyFilter && entry.name.toLowerCase().includes(q);
      if (entry.is_dir) {
        rows.push({ kind: "dir", entry, path: entryPath, depth });
        if (expanded.has(entryPath.join("/"))) {
          rows.push(...buildRows(entryPath, depth + 1, !matchedByName));
        }
      } else {
        rows.push({ kind: "file", entry, path: entryPath, depth });
      }
    }
    return rows;
  };

  const rootEntries = childrenByPath.get("");
  const rootError = errorByPath.get("");
  const rootLoading = rootEntries === undefined && !rootError;

  // `items` is rebuilt fresh every render (it's derived from a recursive,
  // multi-map tree walk via `buildRows`), so effects that depend on it (the
  // scroll-to-target effect below) rerun more than strictly necessary —
  // harmless there since it no-ops immediately once its own condition is
  // false. Memoizing `items` correctly would mean threading `buildRows`'s
  // own closures (childrenByPath/errorByPath/expanded/filter) through a
  // useMemo dependency list; left for a follow-up.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const items: ListItem[] = [
    ...(showRecents ? [
      { kind: "recent-header" as const },
      ...(recentFilesCollapsed ? [] : recentFiles!.map((file) => ({ kind: "recent" as const, file }))),
      { kind: "separator" as const },
    ] : []),
    ...(rootEntries !== undefined ? buildRows([], 0, true) : []),
  ];

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (i) => {
      const item = items[i];
      return item.kind === "dir-empty" && item.path.length === 0 ? ROOT_EMPTY_HEIGHT : ITEM_HEIGHT[item.kind];
    },
    getItemKey: (i) => rowKey(items[i]),
    overscan: 8,
  });

  // Derived, not stored: re-resolves the active row's position by its
  // content identity every render, so a reshape (expand/collapse, filter,
  // reload) that shifts indices around can't silently hand the tab stop to
  // an unrelated row sitting at the old index. Falls back to the first
  // interactive row once the active one is gone (or on first render).
  const activeIndex = (() => {
    const byKey = activeKey === null ? -1 : items.findIndex((it) => rowKey(it) === activeKey);
    return byKey !== -1 ? byKey : items.findIndex(isInteractive);
  })();

  const activateRow = (item: ListItem) => setActiveKey(rowKey(item));

  const rowRef = (index: number) => (el: HTMLButtonElement | null) => {
    if (el) rowRefs.current.set(index, el);
    else rowRefs.current.delete(index);
  };

  const treeItemProps = (index: number) => ({
    ref: rowRef(index),
    role: "treeitem" as const,
    "data-row-index": index,
    tabIndex: index === activeIndex ? 0 : -1,
  });

  // Re-focuses the active row after every render (not just on keyboard
  // moves) — this is what makes it safe to call after scrollToIndex, since
  // the target row may not be mounted yet when a virtualized scroll first
  // lands and only becomes so once react-virtual re-renders with the new
  // window. It also recovers focus when the focused row itself unmounts
  // from under the user (an ancestor collapsing, a refetch dropping the
  // file) — the browser resets focus to <body> in that same commit, which
  // is why "the tree currently has DOM focus" alone isn't the right gate:
  // it would reject exactly the state a just-unmounted row leaves behind.
  // `hadTreeFocusRef` disambiguates that from initial mount (also <body>,
  // but never legitimately focused) so this never steals focus on load or
  // from elsewhere in the app (the filter input, another pane).
  const hadTreeFocusRef = useRef(false);
  useEffect(() => {
    if (activeIndex < 0) return;
    const active = document.activeElement;
    const focusedOutsideTree = active !== null && active !== document.body
      && !parentRef.current?.contains(active);
    if (focusedOutsideTree) {
      hadTreeFocusRef.current = false;
      return;
    }
    // A focused element inside the tree that isn't a managed row — e.g. the
    // Recent group's collapse toggle — owns its own focus; recovering it onto
    // the active row here would yank focus away on every click.
    const focusedNonRowInsideTree = active instanceof HTMLElement
      && active !== document.body
      && !active.matches('[role="treeitem"][data-row-index]');
    if (focusedNonRowInsideTree) return;
    const focusIsUnclaimed = active === null || active === document.body;
    if (focusIsUnclaimed && !hadTreeFocusRef.current) return;
    const el = rowRefs.current.get(activeIndex);
    if (!el) return;
    if (active !== el) el.focus({ preventScroll: true });
    hadTreeFocusRef.current = true;
  });

  const moveActive = (nextIndex: number) => {
    const nextItem = items[nextIndex];
    if (!nextItem) return;
    activateRow(nextItem);
    virtualizer.scrollToIndex(nextIndex, { align: "auto" });
  };

  // Delegated Up/Down/Left/Right/Enter for the whole tree — a single tab
  // stop moves focus between rows instead of Tab walking every row
  // individually. "/" jumps straight to the filter input.
  const handleTreeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (!target.matches('[role="treeitem"][data-row-index]')) return;
    const index = Number(target.dataset.rowIndex);
    const item = items[index];

    if (e.key === "Enter") {
      e.preventDefault();
      target.click();
      return;
    }

    if (e.key === "/") {
      e.preventDefault();
      filterInputRef.current?.focus();
      return;
    }

    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      if (!item || item.kind !== "dir") return;
      e.preventDefault();
      const isExpanded = expanded.has(item.path.join("/"));
      if (e.key === "ArrowRight" && !isExpanded) toggleDir(item.path);
      else if (e.key === "ArrowLeft" && isExpanded) toggleDir(item.path);
      return;
    }

    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();

    const focusable = items
      .map((it, i) => (isInteractive(it) ? i : -1))
      .filter((i) => i !== -1);
    const currentPos = focusable.indexOf(index);
    if (currentPos === -1) return;

    const nextPos = e.key === "ArrowDown"
      ? Math.min(currentPos + 1, focusable.length - 1)
      : Math.max(currentPos - 1, 0);
    moveActive(focusable[nextPos]);
  };

  useEffect(() => {
    if (scrollTarget === null) return;
    const idx = items.findIndex(
      (item) => (item.kind === "dir" || item.kind === "file") && item.path.join("/") === scrollTarget,
    );
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: "center" });
      setScrollTarget(null);
      return;
    }
    // Give up once the target is unreachable — an ancestor failed to load,
    // or a loaded ancestor's listing simply doesn't contain the next
    // segment (e.g. a gitignored or since-deleted entry) — rather than
    // re-scanning the whole tree on every render for the rest of the
    // component's life.
    const segments = scrollTarget.split("/");
    const unreachable = segments.some((segment, i) => {
      const parentKey = segments.slice(0, i).join("/");
      if (errorByPath.has(parentKey)) return true;
      const entries = childrenByPath.get(parentKey);
      return entries !== undefined && !entries.some((e) => e.name === segment);
    });
    if (unreachable) setScrollTarget(null);
  }, [items, scrollTarget, virtualizer, errorByPath, childrenByPath]);

  const handleFileClick = (item: Extract<ListItem, { kind: "file" }>) => {
    activateRow(item);
    if (!onFileSelect) return;
    onFileSelect({ name: item.entry.name, path: absolutePath(folder, item.path) });
  };

  const handleFileDragStart = (path: string) => (e: React.DragEvent<HTMLButtonElement>) => {
    e.dataTransfer.setData(FILE_DRAG_MIME, path);
    e.dataTransfer.setData("text/plain", path);
    e.dataTransfer.effectAllowed = "copy";
  };

  const copyPath = (text: string) => {
    writeText(text).catch(() => toast.error("Couldn't copy path"));
  };

  const buildFileActions = (filePath: string, relPath: string, fileStatus: string | undefined) => [
    {
      label: "Copy path",
      icon: Copy,
      onClick: () => copyPath(filePath),
    },
    {
      label: "Copy relative path",
      icon: Copy,
      onClick: () => copyPath(relPath),
    },
    ...(remoteHost ? [] : [{
      label: "Reveal in file manager",
      icon: FolderOpen,
      onClick: () => {
        revealItemInDir(filePath).catch(() => toast.error("Couldn't reveal file"));
      },
    }]),
    // A per-file path only means anything to a local JetBrains launch — the
    // remote path goes through JetBrains Gateway instead, which ignores it
    // entirely and just opens the SSH connection picker (see WorkspacePanel's
    // toolbar button for that same action, unscoped to any file).
    ...(onOpenInJetBrains && !remoteHost ? [{
      label: "Open in JetBrains",
      icon: JetBrainsIcon,
      onClick: () => onOpenInJetBrains(filePath),
    }] : []),
    ...(onInsertIntoTerminal ? [{
      label: "Insert into terminal",
      icon: TerminalSquare,
      onClick: () => onInsertIntoTerminal(filePath),
    }] : []),
    ...(fileStatus && onShowDiff ? [{
      label: "Show diff",
      icon: GitCompare,
      onClick: () => onShowDiff(relPath),
    }] : []),
  ];

  const breadcrumbSegments = selectedPath && selectedPath.startsWith(`${folder}/`)
    ? selectedPath.slice(folder.length + 1).split("/").slice(0, -1)
    : [];

  return (
    <ConsoleCard className="flex h-full flex-col">
      <ConsoleCardHeader className="flex shrink-0 items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          <button
            type="button"
            onClick={() => jumpToPath([])}
            className="shrink-0 hover:text-foreground"
          >
            <Eyebrow size="md" tone="console">
              Files
            </Eyebrow>
          </button>
          {breadcrumbSegments.map((segment, i) => {
            const segmentPath = breadcrumbSegments.slice(0, i + 1);
            return (
              <span key={segmentPath.join("/")} className="flex min-w-0 items-center gap-1">
                <span className="text-faint-foreground">/</span>
                <button
                  type="button"
                  onClick={() => jumpToPath(segmentPath)}
                  title={segment}
                  className="min-w-0 truncate font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  {segment}
                </button>
              </span>
            );
          })}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton
              icon={showIgnored ? EyeOff : Eye}
              onClick={() => setShowIgnored((v) => !v)}
              label={showIgnored ? "Hide ignored files" : "Show ignored files"}
              className="ml-auto"
            />
          </TooltipTrigger>
          <TooltipContent>{showIgnored ? "Hide ignored files" : "Show ignored files"}</TooltipContent>
        </Tooltip>
      </ConsoleCardHeader>

      <div className="shrink-0 px-3 pb-1 pt-2">
        <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/20 px-2 py-1 focus-ring">
          <Search className="size-2.5 shrink-0 text-subtle-foreground" />
          <input
            ref={filterInputRef}
            id="file-explorer-filter"
            aria-label="Filter files"
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter…"
            className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-subtle-foreground"
          />
        </div>
      </div>

      {rootLoading ? (
        <LoadingState label="Loading files…" className="px-4" />
      ) : rootError ? (
        <AsyncStatusIndicator status="error" error={rootError} onRetry={() => fetchDir([])} subject="files" className="px-4" />
      ) : (
        // Roving-tabindex composite widget: focus lives on the active
        // treeitem child (see treeItemProps above), not the tree container
        // itself — jsx-a11y can't see that through the virtualized children.
        // eslint-disable-next-line jsx-a11y/interactive-supports-focus
        <div
          ref={parentRef}
          role="tree"
          aria-label="Files"
          onKeyDown={handleTreeKeyDown}
          className="flex-1 overflow-y-auto"
        >
          <div style={{ height: virtualizer.getTotalSize() + 12, position: "relative" }}>
            {virtualizer.getVirtualItems().map((vItem) => {
              const item = items[vItem.index];
              return (
                <div
                  key={vItem.key}
                  style={{ position: "absolute", top: vItem.start, width: "100%", height: vItem.size }}
                >
                  {item.kind === "recent-header" && (() => {
                    const Chevron = recentFilesCollapsed ? ChevronRight : ChevronDown;
                    return (
                      <button
                        type="button"
                        onClick={toggleRecentCollapsed}
                        aria-expanded={!recentFilesCollapsed}
                        className="flex h-full w-full items-center gap-1 px-4 text-left text-subtle-foreground transition-colors hover:text-foreground"
                      >
                        <Chevron className="size-2.5 shrink-0 text-faint-foreground" />
                        <Clock className="size-2.5 shrink-0" />
                        <span className="font-mono text-xs tracking-[0.15em] uppercase">Recent</span>
                      </button>
                    );
                  })()}

                  {item.kind === "recent" && (() => {
                    const { Icon, color } = getFileIcon(item.file.name);
                    return (
                      // jsx-a11y can't see through the spread — treeItemProps sets
                      // role="treeitem", not the <button>'s implicit "button" role
                      // it checks aria-selected/aria-level against here.
                      // eslint-disable-next-line jsx-a11y/role-supports-aria-props
                      <button
                        {...treeItemProps(vItem.index)}
                        type="button"
                        aria-selected={selectedPath === item.file.path}
                        aria-level={1}
                        draggable
                        onDragStart={handleFileDragStart(item.file.path)}
                        onClick={() => {
                          activateRow(item);
                          onFileSelect?.(item.file);
                        }}
                        className={`flex h-full w-full items-center gap-2.5 px-4 text-left ${CONSOLE_ROW_TEXT} transition-colors hover:bg-surface-2 hover:text-foreground ${
                          selectedPath === item.file.path ? "bg-muted text-foreground" : "text-muted-foreground"
                        }`}
                      >
                        <Icon className="size-3 shrink-0" style={{ color }} />
                        <TruncatedText value={item.file.name} className="min-w-0 flex-1 font-mono" />
                      </button>
                    );
                  })()}

                  {item.kind === "separator" && (
                    <div className="mx-4 my-1 h-px bg-border/50" />
                  )}

                  {item.kind === "dir" && (() => {
                    const key = item.path.join("/");
                    const isExpanded = expanded.has(key);
                    const Chevron = isExpanded ? ChevronDown : ChevronRight;
                    return (
                      // jsx-a11y can't see through the spread — treeItemProps sets
                      // role="treeitem", not the <button>'s implicit "button" role
                      // it checks aria-selected/aria-level against here.
                      // eslint-disable-next-line jsx-a11y/role-supports-aria-props
                      <button
                        {...treeItemProps(vItem.index)}
                        type="button"
                        aria-expanded={isExpanded}
                        aria-selected={false}
                        aria-level={item.depth + 1}
                        onClick={() => {
                          activateRow(item);
                          // A click is about to fetch/toggle this directory
                          // itself — a hover-prefetch timer left pending from
                          // the same interaction (a click also fires a
                          // synthetic hover on the way to the click event)
                          // would otherwise still be sitting in the map,
                          // redundant at best.
                          cancelPrefetch(item.path);
                          toggleDir(item.path);
                        }}
                        onMouseEnter={() => {
                          if (!isExpanded) schedulePrefetch(item.path);
                        }}
                        onMouseLeave={() => cancelPrefetch(item.path)}
                        onFocus={() => {
                          if (!isExpanded) schedulePrefetch(item.path);
                        }}
                        onBlur={() => cancelPrefetch(item.path)}
                        style={rowIndent(item.depth)}
                        className={`flex h-full w-full items-center gap-1.5 pr-4 text-left ${CONSOLE_ROW_TEXT} text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground`}
                      >
                        <Chevron className="size-2.5 shrink-0 text-faint-foreground" />
                        <Folder className="size-3 shrink-0" style={{ color: "var(--primary)" }} />
                        <TruncatedText value={item.entry.name} className="min-w-0 flex-1 font-mono" />
                      </button>
                    );
                  })()}

                  {item.kind === "dir-loading" && (
                    <div
                      style={rowIndent(item.depth)}
                      className="flex h-full w-full items-center gap-2 pr-4"
                    >
                      <LoadingSpinner className="size-2.5" />
                    </div>
                  )}

                  {item.kind === "dir-error" && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          style={rowIndent(item.depth)}
                          className="flex h-full w-full items-center pr-4 text-left font-mono text-xs text-destructive"
                        >
                          Error reading directory.
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>{item.message}</TooltipContent>
                    </Tooltip>
                  )}

                  {item.kind === "dir-empty" && item.path.length === 0 && (
                    <EmptyState
                      icon={FolderOpen}
                      title={item.filtered ? "No matches." : "This folder is empty."}
                      description={item.filtered ? "Try a different filter." : "Add files to this workspace, then refresh."}
                      action={item.filtered ? undefined : { label: "Refresh", onClick: () => fetchDir([]) }}
                      className="py-6"
                    />
                  )}

                  {item.kind === "dir-empty" && item.path.length > 0 && (
                    <p
                      style={rowIndent(item.depth)}
                      className="flex h-full w-full items-center pr-4 font-mono text-xs text-subtle-foreground"
                    >
                      {item.filtered ? "No matches." : "Empty."}
                    </p>
                  )}

                  {item.kind === "file" && (() => {
                    const relPath = item.path.join("/");
                    const fileStatus = gitStatus?.[relPath];
                    const { Icon, color } = getFileIcon(item.entry.name);
                    const filePath = absolutePath(folder, item.path);
                    const button = (
                      // jsx-a11y can't see through the spread — treeItemProps sets
                      // role="treeitem", not the <button>'s implicit "button" role
                      // it checks aria-selected/aria-level against here.
                      // eslint-disable-next-line jsx-a11y/role-supports-aria-props
                      <button
                        {...treeItemProps(vItem.index)}
                        type="button"
                        aria-selected={selectedPath === filePath}
                        aria-level={item.depth + 1}
                        draggable
                        onDragStart={handleFileDragStart(filePath)}
                        onClick={() => handleFileClick(item)}
                        style={rowIndent(item.depth)}
                        className={`flex h-full w-full items-center gap-2.5 pr-4 text-left ${CONSOLE_ROW_TEXT} transition-colors hover:bg-surface-2 hover:text-foreground ${
                          selectedPath === filePath
                            ? "bg-muted text-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        <Icon className="size-3 shrink-0" style={{ color }} />
                        {fileStatus && <GitStatusChip status={fileStatus} />}
                        <TruncatedText value={item.entry.name} className="min-w-0 flex-1 font-mono" />
                      </button>
                    );

                    return (
                      <RowContextMenu actions={buildFileActions(filePath, relPath, fileStatus)}>
                        {button}
                      </RowContextMenu>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </ConsoleCard>
  );
}
