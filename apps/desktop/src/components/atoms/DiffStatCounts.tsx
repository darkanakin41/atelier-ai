import { cn } from "@/lib/utils";

type Props = {
  added: number;
  removed: number;
  className?: string;
  "data-testid"?: string;
};

export function DiffStatCounts({ added, removed, className, "data-testid": testId }: Props) {
  if (!added && !removed) return null;

  return (
    <span data-testid={testId} className={cn("font-mono text-micro tabular-nums", className)}>
      {added > 0 && <span className="text-pulse">+{added}</span>}
      {added > 0 && removed > 0 && " "}
      {removed > 0 && <span className="text-destructive">-{removed}</span>}
    </span>
  );
}
