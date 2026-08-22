import { useEffect, useState } from "react";
import type { DiffScope, FileDiff } from "@/lib/gitDiff";
import type { SectionState } from "@/components/WorkspacePanel";
import { DiffFileListItem } from "@/components/molecules/DiffFileListItem";
import { DiffHunkView } from "@/components/molecules/DiffHunkView";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { Skeleton } from "@/components/ui/skeleton";

type Props = {
  files: FileDiff[] | null;
  status: SectionState<FileDiff[]>["status"];
  scope: DiffScope;
  onScopeChange: (scope: DiffScope) => void;
};

const SCOPE_OPTIONS = ["all", "staged", "unstaged"] as const;
const SCOPE_LABELS: Record<DiffScope, string> = { all: "All", staged: "Staged", unstaged: "Unstaged" };

export function DiffPanel({ files, status, scope, onScopeChange }: Props) {
  const list = files ?? [];
  const [selectedPath, setSelectedPath] = useState<string | null>(list[0]?.path ?? null);
  const [layout, setLayout] = useState<"unified" | "split">("unified");

  useEffect(() => {
    if (!list.some((f) => f.path === selectedPath)) {
      setSelectedPath(list[0]?.path ?? null);
    }
  }, [list, selectedPath]);

  const selected = list.find((f) => f.path === selectedPath) ?? list[0];
  const isLoading = files === null && status !== "error";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      <div className="flex shrink-0 justify-end">
        <SegmentedControl value={scope} options={SCOPE_OPTIONS} onChange={onScopeChange} labels={SCOPE_LABELS} />
      </div>
      {isLoading ? (
        <div className="flex flex-col gap-1.5" role="status" aria-label="Loading diff">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
      ) : status === "error" ? (
        <div className="flex flex-1 items-center justify-center px-4">
          <p className="text-center font-mono text-micro text-destructive">Couldn't load diff.</p>
        </div>
      ) : list.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-4">
          <p className="text-center font-mono text-micro text-subtle-foreground">No changes.</p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          <ConsoleCard className="flex w-1/3 shrink-0 flex-col">
            <ConsoleCardHeader className="shrink-0" label="Files" />
            <div className="flex flex-col overflow-y-auto">
              {list.map((f) => (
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
                selected.hunks.map((hunk, i) => (
                  <DiffHunkView key={i} hunk={hunk} layout={layout} path={selected.path} />
                ))
              )}
            </div>
          </ConsoleCard>
        </div>
      )}
    </div>
  );
}
