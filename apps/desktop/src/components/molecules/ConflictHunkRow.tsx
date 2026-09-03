import type { ConflictHunk, ConflictSide } from "@/lib/gitConflicts";
import { Button } from "@/components/ui/button";

type Props = {
  hunk: ConflictHunk;
  disabled?: boolean;
  onPick: (side: ConflictSide) => void;
};

/** One conflicting hunk, ours/theirs side-by-side, with a pick button per side. */
export function ConflictHunkRow({ hunk, disabled, onPick }: Props) {
  return (
    <div className="flex flex-col gap-1 rounded border border-border/60 p-1.5">
      <div className="grid grid-cols-2 gap-1.5">
        <div className="flex flex-col gap-1">
          <span className="font-mono text-micro text-subtle-foreground">Ours</span>
          <pre className="max-h-32 overflow-auto rounded bg-pulse/10 p-1.5 font-mono text-micro whitespace-pre-wrap">{hunk.ours}</pre>
          <Button type="button" variant="secondary" size="xs" disabled={disabled} onClick={() => onPick("ours")}>
            Use ours
          </Button>
        </div>
        <div className="flex flex-col gap-1">
          <span className="font-mono text-micro text-subtle-foreground">Theirs</span>
          <pre className="max-h-32 overflow-auto rounded bg-sky/10 p-1.5 font-mono text-micro whitespace-pre-wrap">{hunk.theirs}</pre>
          <Button type="button" variant="secondary" size="xs" disabled={disabled} onClick={() => onPick("theirs")}>
            Use theirs
          </Button>
        </div>
      </div>
    </div>
  );
}
