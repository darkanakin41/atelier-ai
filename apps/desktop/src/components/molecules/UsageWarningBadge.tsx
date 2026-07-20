import { TriangleAlert } from "lucide-react";
import type { UsageWarning } from "@/lib/usage";

export function UsageWarningBadge({ warning }: { warning: UsageWarning }) {
  if (warning.level !== "warning") return null;

  const pct = Math.round(warning.percentOfPeak);

  return (
    <span
      role="status"
      title={`Heavy usage today — ${pct}% of your recent peak day. You may be close to a plan or rate limit.`}
      className="flex items-center text-amber-500"
    >
      <TriangleAlert className="size-3.5" aria-hidden="true" />
      <span className="sr-only">Heavy usage today — {pct}% of your recent peak day.</span>
    </span>
  );
}
