import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowLeft, Clock, Eye, EyeOff, Folder, GitCompare, Search } from "lucide-react";
import { parseError } from "@/lib/error";
import { getFileIcon } from "@/lib/fileIcons";
import { FILE_DRAG_MIME } from "@/lib/terminalInput";
import { localOrRemote } from "@/lib/workspaceIpc";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { CONSOLE_ROW_TEXT } from "@/lib/consoleStyles";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { EmptyState } from "@/components/atoms/EmptyState";
import { GitStatusChip } from "@/components/atoms/GitStatusChip";
import { IconButton } from "@/components/atoms/IconButton";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { RowContextMenu } from "@/components/molecules/RowContextMenu";

type FsEntry = { name: string; is_dir: boolean };
type RecentFile = { name: string; path: string };

type ListItem =
  | { kind: "recent-header" }
  | { kind: "recent"; file: RecentFile }
  | { kind: "separator" }
  | { kind: "dir"; entry: FsEntry }
  | { kind: "file"; entry: FsEntry };

const ITEM_HEIGHT: Record<ListItem["kind"], number> = {
  "recent-header": 20,
  recent: 32,
  separator: 9,
  dir: 32,
  file: 32,
};

function absoluteEntryPath(folder: string, currentPath: string[], name?: string): string {
  const parts = name ? [...currentPath, name] : currentPath;
  return parts.length === 0 ? folder : `${folder}/${parts.join("/")}`;
}

type Props = {
  folder: string;
  remoteHost?: string;
  currentPath: string[];
  onNavigate: (path: string[]) => void;
  onFileSelect?: (file: { name: string; path: string }) => void;
  selectedPath?: string;
  gitStatus?: Record<string, string>;
  recentFiles?: RecentFile[];
  onShowDiff?: (path: string) => void;
};

export function FileExplorer({
  folder,
  remoteHost,
  currentPath,
  onNavigate,
  onFileSelect,
  selectedPath,
  gitStatus,
  recentFiles,
  onShowDiff,
}: Props) {
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showIgnored, setShowIgnored] = useState(false);
  const [filter, setFilter] = useState("");
  const parentRef = useRef<HTMLDivElement>(null);

  // Narrowing the view by name shouldn't strand the user on a filtered-away
  // directory listing from the previous location.
  useEffect(() => {
    setFilter("");
  }, [folder, remoteHost, currentPath]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const absPath = absoluteEntryPath(folder, currentPath);

    const [cmd, args] = localOrRemote(remoteHost, "local_read_dir", "remote_read_dir", {
      folder: absPath,
      showIgnored,
    });

    invoke<FsEntry[]>(cmd, args)
      .then((e) => {
        if (cancelled) return;
        setEntries(e);
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(parseError(e));
        setLoading(false);
      });

    return () => { cancelled = true; };
  }, [folder, remoteHost, currentPath, showIgnored]);

  const q = filter.trim().toLowerCase();
  const filteredEntries = q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries;
  const showRecents = !q && currentPath.length === 0 && recentFiles && recentFiles.length > 0;

  const items: ListItem[] = [
    ...(showRecents ? [
      { kind: "recent-header" as const },
      ...recentFiles!.map((file) => ({ kind: "recent" as const, file })),
      { kind: "separator" as const },
    ] : []),
    ...filteredEntries.map((entry) =>
      entry.is_dir
        ? { kind: "dir" as const, entry }
        : { kind: "file" as const, entry },
    ),
  ];

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (i) => ITEM_HEIGHT[items[i].kind],
    overscan: 8,
  });

  const navigateUp = () => onNavigate(currentPath.slice(0, -1));
  const navigateInto = (name: string) => onNavigate([...currentPath, name]);

  const handleFileClick = (name: string) => {
    if (!onFileSelect) return;
    onFileSelect({ name, path: absoluteEntryPath(folder, currentPath, name) });
  };

  const handleFileDragStart = (path: string) => (e: React.DragEvent<HTMLButtonElement>) => {
    e.dataTransfer.setData(FILE_DRAG_MIME, path);
    e.dataTransfer.setData("text/plain", path);
    e.dataTransfer.effectAllowed = "copy";
  };

  const relativePath = currentPath.join("/");

  return (
    <ConsoleCard className="flex h-full flex-col">
      <ConsoleCardHeader className="flex shrink-0 items-center gap-2">
        {currentPath.length > 0 ? (
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <IconButton icon={ArrowLeft} onClick={navigateUp} label="Go up" />
              </TooltipTrigger>
              <TooltipContent>Go up</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  tabIndex={0}
                  className="min-w-0 flex-1 truncate font-mono text-micro text-muted-foreground"
                >
                  {currentPath[currentPath.length - 1]}
                </span>
              </TooltipTrigger>
              <TooltipContent>{relativePath}</TooltipContent>
            </Tooltip>
          </>
        ) : (
          <Eyebrow size="md" tone="console">
            Files
          </Eyebrow>
        )}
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
        <div className="flex items-center gap-1.5 rounded border border-border bg-muted/20 px-2 py-1">
          <Search className="size-2.5 shrink-0 text-subtle-foreground" />
          <input
            id="file-explorer-filter"
            aria-label="Filter files"
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter…"
            className="min-w-0 flex-1 bg-transparent font-mono text-micro text-foreground outline-none placeholder:text-subtle-foreground"
          />
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center px-4 py-3">
          <LoadingSpinner className="size-3" />
        </div>
      ) : error ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <p tabIndex={0} className="px-4 py-2 font-mono text-micro text-destructive">
              Error reading directory.
            </p>
          </TooltipTrigger>
          <TooltipContent>{error}</TooltipContent>
        </Tooltip>
      ) : items.length === 0 ? (
        <EmptyState title={q ? "No matches." : "Empty."} className="px-4 py-2" />
      ) : (
        <div ref={parentRef} className="flex-1 overflow-y-auto">
          <div style={{ height: virtualizer.getTotalSize() + 12, position: "relative" }}>
            {virtualizer.getVirtualItems().map((vItem) => {
              const item = items[vItem.index];
              return (
                <div
                  key={vItem.key}
                  style={{ position: "absolute", top: vItem.start, width: "100%", height: vItem.size }}
                >
                  {item.kind === "recent-header" && (
                    <div className="flex items-center gap-1 px-4 pt-1">
                      <Clock className="size-2.5 text-subtle-foreground" />
                      <span className="font-mono text-micro tracking-[0.15em] uppercase text-subtle-foreground">Recent</span>
                    </div>
                  )}

                  {item.kind === "recent" && (() => {
                    const { Icon, color } = getFileIcon(item.file.name);
                    return (
                      <button
                        type="button"
                        draggable
                        onDragStart={handleFileDragStart(item.file.path)}
                        onClick={() => onFileSelect?.(item.file)}
                        className={`flex h-full w-full items-center gap-2.5 px-4 text-left ${CONSOLE_ROW_TEXT} transition-colors hover:bg-surface-2 hover:text-foreground ${
                          selectedPath === item.file.path ? "bg-muted text-foreground" : "text-muted-foreground"
                        }`}
                      >
                        <Icon className="size-3 shrink-0" style={{ color }} />
                        <span className="min-w-0 flex-1 truncate font-mono">{item.file.name}</span>
                      </button>
                    );
                  })()}

                  {item.kind === "separator" && (
                    <div className="mx-4 my-1 h-px bg-border/50" />
                  )}

                  {item.kind === "dir" && (
                    <button
                      type="button"
                      onClick={() => navigateInto(item.entry.name)}
                      className={`flex h-full w-full items-center gap-2.5 px-4 text-left ${CONSOLE_ROW_TEXT} text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground`}
                    >
                      <Folder className="size-3 shrink-0" style={{ color: "var(--primary)" }} />
                      <span className="min-w-0 flex-1 truncate font-mono">{item.entry.name}</span>
                    </button>
                  )}

                  {item.kind === "file" && (() => {
                    const relPath = [...currentPath, item.entry.name].join("/");
                    const fileStatus = gitStatus?.[relPath];
                    const { Icon, color } = getFileIcon(item.entry.name);
                    const filePath = absoluteEntryPath(folder, currentPath, item.entry.name);
                    const button = (
                      <button
                        type="button"
                        draggable
                        onDragStart={handleFileDragStart(filePath)}
                        onClick={() => handleFileClick(item.entry.name)}
                        className={`flex h-full w-full items-center gap-2.5 px-4 text-left ${CONSOLE_ROW_TEXT} transition-colors hover:bg-surface-2 hover:text-foreground ${
                          selectedPath === filePath
                            ? "bg-muted text-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        <Icon className="size-3 shrink-0" style={{ color }} />
                        {fileStatus && <GitStatusChip status={fileStatus} />}
                        <span className="min-w-0 flex-1 truncate font-mono">{item.entry.name}</span>
                      </button>
                    );

                    const showDiffAction = fileStatus && onShowDiff
                      ? { label: "Show diff", icon: GitCompare, onClick: () => onShowDiff(relPath) }
                      : undefined;

                    return (
                      <RowContextMenu action={showDiffAction}>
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
