import { formatResetsAt, formatCountdown, RATE_LIMIT_TONE } from "@/lib/rateLimits";
import type { UsageIndicator } from "@/lib/useUsageWarning";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Chip } from "@/components/atoms/Chip";

function percentOf(indicator: UsageIndicator): number {
  return indicator.source === "quota" ? indicator.percent : indicator.percentOfPeak;
}

function resetLabel(indicator: UsageIndicator): string | null {
  if (indicator.source !== "quota") return null;
  if (indicator.level === "recovering") return formatCountdown(indicator.resetsAt);
  const formatted = formatResetsAt(indicator.resetsAt);
  return formatted ? `resets ${formatted}` : null;
}

function titleFor(indicator: UsageIndicator): string {
  if (indicator.source === "quota") {
    const pct = Math.round(indicator.percent);
    const formatted = formatResetsAt(indicator.resetsAt);
    const reset = formatted ? `, resets ${formatted}` : "";
    const windowLabel = indicator.window === "5h" ? "5h window" : "7d window";
    if (indicator.level === "recovering") {
      const countdown = formatCountdown(indicator.resetsAt);
      return `Rate limit exhausted (${windowLabel}) — recovering${countdown ? `, resets in ${countdown}` : ""}.`;
    }
    return `Heavy usage — ${pct}% of your Claude rate-limit ${windowLabel}${reset}.`;
  }
  const pct = Math.round(indicator.percentOfPeak);
  return `Heavy usage today — ${pct}% of your recent peak day. You may be close to a plan or rate limit.`;
}

/**
 * A visible pill (percent + reset time), not just an icon with sr-only text
 * (#363) — clickable through to the Usage view wherever it's mounted. Hidden
 * entirely at "ok", since that's the state that needs no attention at all.
 */
export function UsageWarningBadge({ indicator, onClick }: { indicator: UsageIndicator; onClick?: () => void }) {
  if (indicator.level === "ok") return null;

  const title = titleFor(indicator);
  const pct = Math.round(percentOf(indicator));
  const reset = resetLabel(indicator);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={onClick} className="inline-flex">
          <Chip tone={RATE_LIMIT_TONE[indicator.level]} variant="filled" size="sm" className="gap-1 tabular-nums">
            <span aria-hidden="true">⚠</span>
            <span>{pct}%</span>
            {reset && <span className="text-subtle-foreground">· {reset}</span>}
            <span className="sr-only">{title}</span>
          </Chip>
        </button>
      </TooltipTrigger>
      <TooltipContent>{title}</TooltipContent>
    </Tooltip>
  );
}
