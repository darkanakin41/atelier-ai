import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { FileDiff } from "@/lib/gitDiff";
import { DiffFileListItem } from "@/components/molecules/DiffFileListItem";
import { DiffHunkView } from "@/components/molecules/DiffHunkView";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";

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
    <div className="flex min-h-0 flex-1 gap-3 p-3">
      <ConsoleCard className="flex w-1/3 shrink-0 flex-col">
        <ConsoleCardHeader className="shrink-0" label="Files" />
        <div className="flex flex-col overflow-y-auto">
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
      </ConsoleCard>
      <ConsoleCard className="flex min-w-0 flex-1 flex-col">
        <ConsoleCardHeader className="flex shrink-0 justify-end">
          <div className="flex items-center gap-0.5 rounded-sm border border-border/60 bg-card/60 p-0.5">
            <button
              type="button"
              onClick={() => setLayout("unified")}
              className={cn(
                "rounded-sm px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors",
                layout === "unified"
                  ? "bg-muted/60 text-foreground"
                  : "text-muted-foreground/40 hover:text-muted-foreground",
              )}
              style={layout === "unified" ? { boxShadow: "inset 0 0 0 1px var(--primary-dim)" } : undefined}
            >
              Unified
            </button>
            <button
              type="button"
              onClick={() => setLayout("split")}
              className={cn(
                "rounded-sm px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors",
                layout === "split"
                  ? "bg-muted/60 text-foreground"
                  : "text-muted-foreground/40 hover:text-muted-foreground",
              )}
              style={layout === "split" ? { boxShadow: "inset 0 0 0 1px var(--primary-dim)" } : undefined}
            >
              Split
            </button>
          </div>
        </ConsoleCardHeader>
        <div className="flex-1 overflow-y-auto">
          {selected.hunks.length === 0 ? (
            <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">No hunks (rename only).</p>
          ) : (
            selected.hunks.map((hunk, i) => <DiffHunkView key={i} hunk={hunk} layout={layout} />)
          )}
        </div>
      </ConsoleCard>
    </div>
  );
}
