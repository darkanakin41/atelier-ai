import { TriangleAlert } from "lucide-react";
import { formatResetsAt } from "@/lib/rateLimits";
import type { UsageIndicator } from "@/lib/useUsageWarning";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

function titleFor(indicator: UsageIndicator): string {
  if (indicator.source === "quota") {
    const pct = Math.round(indicator.percent);
    const formatted = formatResetsAt(indicator.resetsAt);
    const reset = formatted ? `, resets ${formatted}` : "";
    return `Heavy usage — ${pct}% of your Claude rate-limit window${reset}.`;
  }
  const pct = Math.round(indicator.percentOfPeak);
  return `Heavy usage today — ${pct}% of your recent peak day. You may be close to a plan or rate limit.`;
}

export function UsageWarningBadge({ indicator, onClick }: { indicator: UsageIndicator; onClick?: () => void }) {
  if (indicator.level !== "warning") return null;

  const title = titleFor(indicator);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={onClick} className="flex items-center text-signal-amber">
          <TriangleAlert className="size-3.5" aria-hidden="true" />
          <span className="sr-only">{title}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent>{title}</TooltipContent>
    </Tooltip>
  );
}
