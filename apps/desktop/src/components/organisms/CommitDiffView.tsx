import { useEffect, useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { computeDiffStat, type FileDiff } from "@/lib/gitDiff";
import { DiffFileListItem } from "@/components/molecules/DiffFileListItem";
import { DiffHunkList } from "@/components/molecules/DiffHunkList";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { IconButton } from "@/components/atoms/IconButton";

type Props = {
  files: FileDiff[] | null;
  onBack: () => void;
  /** Why `files` could not be read, or null. */
  error?: unknown;
  onRetry?: () => void;
};

export function CommitDiffView({ files, onBack, error = null, onRetry }: Props) {
  const list = useMemo(() => files ?? [], [files]);
  const [selectedPath, setSelectedPath] = useState<string | null>(list[0]?.path ?? null);

  useEffect(() => {
    if (!list.some((f) => f.path === selectedPath)) {
      setSelectedPath(list[0]?.path ?? null);
    }
  }, [list, selectedPath]);

  const selected = list.find((f) => f.path === selectedPath) ?? list[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <IconButton icon={ArrowLeft} label="Back to commit log" size="sm" onClick={onBack} className="self-start" />
      {error !== null ? (
        <AsyncStatusIndicator status="error" error={error} onRetry={onRetry} subject="diff" />
      ) : files === null ? (
        <p className="font-mono text-xs text-subtle-foreground">Loading diff…</p>
      ) : list.length === 0 ? (
        <p className="font-mono text-xs text-subtle-foreground">No changes in this commit.</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-1">
          <div className="flex max-h-32 flex-col overflow-y-auto">
            {list.map((file) => (
              <DiffFileListItem
                key={file.path}
                path={file.path}
                status={file.status}
                selected={file.path === selected.path}
                onSelect={() => setSelectedPath(file.path)}
                {...computeDiffStat(file)}
              />
            ))}
          </div>
          {selected.hunks.length === 0 ? (
            <p className="px-1 py-1 font-mono text-xs text-subtle-foreground">No hunks (rename only).</p>
          ) : (
            <DiffHunkList hunks={selected.hunks} layout="unified" path={selected.path} />
          )}
        </div>
      )}
    </div>
  );
}
