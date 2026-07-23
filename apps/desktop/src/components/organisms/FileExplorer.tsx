import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowLeft, Clock, Folder } from "lucide-react";
import { cn } from "@/lib/utils";
import { parseError } from "@/lib/error";
import { getFileIcon } from "@/lib/fileIcons";
import { FILE_DRAG_MIME } from "@/lib/terminalInput";
import { localOrRemote } from "@/lib/workspaceIpc";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { CONSOLE_HEADER_LABEL, CONSOLE_ROW_TEXT } from "@/lib/consoleStyles";
import { EmptyState } from "@/components/atoms/EmptyState";
import { GitStatusChip } from "@/components/atoms/GitStatusChip";
import { IconButton } from "@/components/atoms/IconButton";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";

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
}: Props) {
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const absPath = absoluteEntryPath(folder, currentPath);

    const [cmd, args] = localOrRemote(remoteHost, "local_read_dir", "remote_read_dir", { folder: absPath });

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
  }, [folder, remoteHost, currentPath]);

  const showRecents = currentPath.length === 0 && recentFiles && recentFiles.length > 0;

  const items: ListItem[] = [
    ...(showRecents ? [
      { kind: "recent-header" as const },
      ...recentFiles!.map((file) => ({ kind: "recent" as const, file })),
      { kind: "separator" as const },
    ] : []),
    ...entries.map((entry) =>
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
            <IconButton icon={ArrowLeft} onClick={navigateUp} title="Go up" />
            <span
              className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground/60"
              title={relativePath}
            >
              {currentPath[currentPath.length - 1]}
            </span>
          </>
        ) : (
          <span className={cn("font-mono", CONSOLE_HEADER_LABEL)}>
            Files
          </span>
        )}
      </ConsoleCardHeader>

      {loading ? (
        <div className="flex justify-center px-4 py-3">
          <LoadingSpinner className="size-3" />
        </div>
      ) : error ? (
        <p className="px-4 py-2 font-mono text-[10px] text-destructive/60" title={error}>
          Error reading directory.
        </p>
      ) : items.length === 0 ? (
        <EmptyState title="Empty." className="px-4 py-2" />
      ) : (
        <div ref={parentRef} className="flex-1 overflow-y-auto">
          <div style={{ height: virtualizer.getTotalSize() + 12, position: "relative" }}>
            {virtualizer.getVirtualItems().map((vItem) => {
              const item = items[vItem.index];
              return (
                <div
                  key={vItem.key}
                  style={{ position: "absolute", top: vItem.start, width: "100%", height: vItem.size }}
                  className={vItem.index === 0 || item.kind === "separator" || items[vItem.index - 1]?.kind === "separator" ? undefined : "border-t border-border/60"}
                >
                  {item.kind === "recent-header" && (
                    <div className="flex items-center gap-1 px-4 pt-1">
                      <Clock className="size-2.5 text-muted-foreground/25" />
                      <span className="font-mono text-[8px] tracking-[0.15em] uppercase text-muted-foreground/25">Recent</span>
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
                        className={`flex h-full w-full items-center gap-2.5 px-4 text-left ${CONSOLE_ROW_TEXT} transition-colors hover:bg-muted/60 hover:text-foreground ${
                          selectedPath === item.file.path ? "bg-muted/40 text-foreground" : "text-muted-foreground/40"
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
                      className={`flex h-full w-full items-center gap-2.5 px-4 text-left ${CONSOLE_ROW_TEXT} text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground`}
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
                    return (
                      <button
                        type="button"
                        draggable
                        onDragStart={handleFileDragStart(filePath)}
                        onClick={() => handleFileClick(item.entry.name)}
                        className={`flex h-full w-full items-center gap-2.5 px-4 text-left ${CONSOLE_ROW_TEXT} transition-colors hover:bg-muted/60 hover:text-foreground ${
                          selectedPath?.endsWith(`/${item.entry.name}`) || selectedPath === item.entry.name
                            ? "bg-muted/40 text-foreground"
                            : "text-muted-foreground/40"
                        }`}
                      >
                        <Icon className="size-3 shrink-0" style={{ color }} />
                        {fileStatus && <GitStatusChip status={fileStatus} />}
                        <span className="min-w-0 flex-1 truncate font-mono">{item.entry.name}</span>
                      </button>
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
