import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowLeft, Clock, Folder } from "lucide-react";
import { parseError } from "@/lib/error";
import { getFileIcon } from "@/lib/fileIcons";
import { localOrRemote } from "@/lib/workspaceIpc";
import { EmptyState } from "@/components/atoms/EmptyState";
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
  recent: 28,
  separator: 9,
  dir: 28,
  file: 28,
};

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

    const absPath =
      currentPath.length === 0 ? folder : `${folder}/${currentPath.join("/")}`;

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
    const pathParts = currentPath.length === 0 ? [name] : [...currentPath, name];
    onFileSelect({ name, path: `${folder}/${pathParts.join("/")}` });
  };

  const relativePath = currentPath.join("/");

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3">
        {currentPath.length > 0 ? (
          <>
            <button
              type="button"
              onClick={navigateUp}
              title="Go up"
              className="shrink-0 rounded p-0.5 text-muted-foreground/40 transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              <ArrowLeft className="size-2.5" />
            </button>
            <span
              className="min-w-0 flex-1 truncate font-mono text-[9px] text-muted-foreground/60"
              title={relativePath}
            >
              {currentPath[currentPath.length - 1]}
            </span>
          </>
        ) : (
          <span className="font-mono text-[9px] font-medium tracking-[0.2em] uppercase text-muted-foreground/50">
            Files
          </span>
        )}
      </div>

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
                        onClick={() => onFileSelect?.(item.file)}
                        className={`flex h-full w-full items-center gap-2 rounded px-4 text-left transition-colors hover:bg-muted/60 hover:text-foreground ${
                          selectedPath === item.file.path ? "bg-muted/40 text-foreground" : "text-muted-foreground/40"
                        }`}
                      >
                        <Icon className="size-3 shrink-0" style={{ color }} />
                        <span className="min-w-0 flex-1 truncate font-mono text-[10px]">{item.file.name}</span>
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
                      className="flex h-full w-full items-center gap-2 rounded px-4 text-left text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                    >
                      <Folder className="size-3 shrink-0" style={{ color: "var(--amber)" }} />
                      <span className="min-w-0 flex-1 truncate font-mono text-[10px]">{item.entry.name}</span>
                    </button>
                  )}

                  {item.kind === "file" && (() => {
                    const relPath = [...currentPath, item.entry.name].join("/");
                    const fileStatus = gitStatus?.[relPath];
                    const { Icon, color } = getFileIcon(item.entry.name);
                    return (
                      <button
                        type="button"
                        onClick={() => handleFileClick(item.entry.name)}
                        className={`flex h-full w-full items-center gap-2 rounded px-4 text-left transition-colors hover:bg-muted/60 hover:text-foreground ${
                          selectedPath?.endsWith(`/${item.entry.name}`) || selectedPath === item.entry.name
                            ? "bg-muted/40 text-foreground"
                            : "text-muted-foreground/40"
                        }`}
                      >
                        <Icon className="size-3 shrink-0" style={{ color }} />
                        {fileStatus && (
                          <span
                            className="shrink-0 font-mono text-[9px] font-bold leading-none"
                            style={{
                              color:
                                fileStatus === "A" ? "oklch(0.72 0.19 148)" :
                                fileStatus === "D" ? "var(--destructive)" :
                                fileStatus === "?" ? "var(--muted-foreground)" :
                                "var(--amber)",
                            }}
                          >
                            {fileStatus}
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate font-mono text-[10px]">{item.entry.name}</span>
                      </button>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
