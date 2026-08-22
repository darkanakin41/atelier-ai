import { useEffect, useState } from "react";
import type { DiffScope, FileDiff } from "@/lib/gitDiff";
import { DiffFileListItem } from "@/components/molecules/DiffFileListItem";
import { DiffHunkView } from "@/components/molecules/DiffHunkView";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";

type Props = { files: FileDiff[]; scope: DiffScope; onScopeChange: (scope: DiffScope) => void };

const SCOPE_OPTIONS = ["all", "staged", "unstaged"] as const;
const SCOPE_LABELS: Record<DiffScope, string> = { all: "All", staged: "Staged", unstaged: "Unstaged" };

export function DiffPanel({ files, scope, onScopeChange }: Props) {
  const [selectedPath, setSelectedPath] = useState<string | null>(files[0]?.path ?? null);
  const [layout, setLayout] = useState<"unified" | "split">("unified");

  useEffect(() => {
    if (!files.some((f) => f.path === selectedPath)) {
      setSelectedPath(files[0]?.path ?? null);
    }
  }, [files, selectedPath]);

  const selected = files.find((f) => f.path === selectedPath) ?? files[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      <div className="flex shrink-0 justify-end">
        <SegmentedControl value={scope} options={SCOPE_OPTIONS} onChange={onScopeChange} labels={SCOPE_LABELS} />
      </div>
      {files.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-4">
          <p className="text-center font-mono text-micro text-subtle-foreground">No changes.</p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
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
              <SegmentedControl value={layout} options={["unified", "split"]} onChange={setLayout} />
            </ConsoleCardHeader>
            <div className="flex-1 overflow-y-auto">
              {selected.hunks.length === 0 ? (
                <p className="px-4 py-3 font-mono text-micro text-subtle-foreground">No hunks (rename only).</p>
              ) : (
                selected.hunks.map((hunk, i) => <DiffHunkView key={i} hunk={hunk} layout={layout} />)
              )}
            </div>
          </ConsoleCard>
        </div>
      )}
    </div>
  );
}
