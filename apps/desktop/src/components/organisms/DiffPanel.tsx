import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { FileDiff } from "@/lib/gitDiff";
import { DiffFileListItem } from "@/components/molecules/DiffFileListItem";
import { DiffHunkView } from "@/components/molecules/DiffHunkView";

type Props = { files: FileDiff[] };

export function DiffPanel({ files }: Props) {
  const [selectedPath, setSelectedPath] = useState<string | null>(files[0]?.path ?? null);
  const [layout, setLayout] = useState<"unified" | "split">("unified");

  useEffect(() => {
    if (!files.some((f) => f.path === selectedPath)) {
      setSelectedPath(files[0]?.path ?? null);
    }
  }, [files, selectedPath]);

  if (files.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center px-4">
        <p className="text-center font-mono text-[10px] text-muted-foreground/30">No changes.</p>
      </div>
    );
  }

  const selected = files.find((f) => f.path === selectedPath) ?? files[0];

  return (
    <div className="flex min-h-0 flex-1">
      <div className="w-1/3 shrink-0 overflow-y-auto border-r border-border">
        {files.map((f) => (
          <DiffFileListItem
            key={f.path}
            path={f.path}
            status={f.status}
            selected={f.path === selected.path}
            onSelect={() => setSelectedPath(f.path)}
          />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="flex shrink-0 justify-end gap-1 border-b border-border px-2 py-1">
          <button
            type="button"
            onClick={() => setLayout("unified")}
            className={cn(
              "rounded px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em]",
              layout === "unified" ? "text-foreground" : "text-muted-foreground/40",
            )}
          >
            Unified
          </button>
          <button
            type="button"
            onClick={() => setLayout("split")}
            className={cn(
              "rounded px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em]",
              layout === "split" ? "text-foreground" : "text-muted-foreground/40",
            )}
          >
            Split
          </button>
        </div>
        {selected.hunks.length === 0 ? (
          <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">No hunks (rename only).</p>
        ) : (
          selected.hunks.map((hunk, i) => <DiffHunkView key={i} hunk={hunk} layout={layout} />)
        )}
      </div>
    </div>
  );
}
