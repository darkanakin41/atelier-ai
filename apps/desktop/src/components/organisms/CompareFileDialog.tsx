import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { DiffStatCounts } from "@/components/atoms/DiffStatCounts";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { CompareSideStatus } from "@/components/molecules/CompareSideStatus";
import { DiffHunkList } from "@/components/molecules/DiffHunkList";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { computeDiffStat, TRUNCATED_NOTE } from "@/lib/gitDiff";
import type { DiffLoad } from "@/lib/workspaceCompare";

type CompareFileSide = {
  key: string;
  title: string;
  /** Set when the file has another path on this side. */
  path?: string;
  hasWorkspace: boolean;
  diff: DiffLoad;
  onRetry: () => void;
};

type Props = {
  path: string;
  verdict: string;
  sides: CompareFileSide[];
  /** The diffs count from the commit both branches share, and not each from its own last commit. */
  sinceSharedCommit?: boolean;
  onClose: () => void;
  /** Puts the focus back: without a trigger, Radix leaves it nowhere. */
  onRestoreFocus: () => void;
};

export function CompareFileDialog({ path, verdict, sides, sinceSharedCommit = false, onClose, onRestoreFocus }: Props) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        onCloseAutoFocus={onRestoreFocus}
        className="flex h-[calc(100vh-2rem)] flex-col sm:max-w-[min(96rem,calc(100%-2rem))]"
      >
        <DialogHeader>
          <DialogTitle className="break-all pr-8 font-mono text-xs">{path}</DialogTitle>
          <DialogDescription className="text-xs">
            {verdict} Each side shows the changes since {sinceSharedCommit ? "the commit both branches share" : "its own last commit"}.
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 flex-1 auto-rows-fr gap-3 min-[1000px]:grid-cols-2">
          {sides.map((side) => {
            // The last row of a path is the one the comparison keeps.
            const sidePath = side.path ?? path;
            const file = side.diff.files.filter((candidate) => candidate.path === sidePath).pop();
            return (
              <ConsoleCard key={side.key} className="flex min-h-0 min-w-0 flex-col">
                <ConsoleCardHeader label={sidePath === path ? side.title : `${side.title} · ${sidePath}`} className="flex shrink-0 items-center justify-between">
                  {file && <DiffStatCounts {...computeDiffStat(file)} />}
                </ConsoleCardHeader>
                <CompareSideStatus hasWorkspace={side.hasWorkspace} diff={side.diff} onRetry={side.onRetry}>
                  {!file && side.diff.files.untrackedError ? (
                    <AsyncStatusIndicator status="error" error={side.diff.files.untrackedError} subject="untracked files" onRetry={side.onRetry} />
                  ) : !file ? (
                    <p className="px-3 py-2 font-mono text-xs text-subtle-foreground">This workspace has no {sinceSharedCommit ? "" : "uncommitted "}change to this file.</p>
                  ) : file.hunks.length === 0 ? (
                    <p className="px-3 py-2 font-mono text-xs text-subtle-foreground">
                      No text changes to show (rename, binary, empty file or mode change).
                    </p>
                  ) : (
                    <DiffHunkList
                      hunks={file.hunks}
                      layout="unified"
                      path={sidePath}
                      label={`${side.title} changes`}
                      note={file.truncatedFrom != null ? TRUNCATED_NOTE : undefined}
                    />
                  )}
                </CompareSideStatus>
              </ConsoleCard>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
