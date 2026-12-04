import { cn } from "@/lib/utils";

/** Small mono marker for a setting whose value differs from its default. */
export function ModifiedBadge({ className }: { className?: string }) {
  return <span className={cn("font-mono text-micro text-signal-amber", className)}>modified</span>;
}
