import { formatAdded, type DiffStat } from "@/lib/gitDiff";
import { cn } from "@/lib/utils";

type Props = DiffStat & {
  className?: string;
  "data-testid"?: string;
};

export function DiffStatCounts({ added, removed, atLeast, className, "data-testid": testId }: Props) {
  if (!added && !removed) return null;

  return (
    <span data-testid={testId} className={cn("font-mono text-xs tabular-nums", className)}>
      {added > 0 && <span className="text-pulse">{formatAdded({ added, atLeast })}</span>}
      {added > 0 && removed > 0 && " "}
      {removed > 0 && <span className="text-destructive">-{removed}</span>}
    </span>
  );
}
