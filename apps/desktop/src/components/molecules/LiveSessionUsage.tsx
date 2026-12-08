import { FocusableTooltipTarget } from "@/components/atoms/FocusableTooltipTarget";
import { QuotaMeter } from "@/components/atoms/QuotaMeter";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { LiveSessionUsage as Usage } from "@/lib/liveSessions";

type Props = { usage: Usage };

function usageDetail(usage: Extract<Usage, { kind: "known" }>): string {
  return [
    `${usage.tokens} tokens`,
    `est. ${usage.cost}`,
    ...(usage.contextPct !== null ? [`context ${usage.contextPct}%`] : []),
    usage.windowPct !== null ? `${Math.round(usage.windowPct)}% of the 5-hour window used` : "no 5-hour window data",
  ].join(" · ");
}

/** A live session's estimated cost and the used share of its login's 5-hour window. */
export function LiveSessionUsage({ usage }: Props) {
  if (usage.kind === "unsupported") {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <FocusableTooltipTarget className="font-mono text-xs text-subtle-foreground focus-ring">n/a</FocusableTooltipTarget>
        </TooltipTrigger>
        <TooltipContent>Usage is only read from Claude Code transcripts, not {usage.agentLabel}.</TooltipContent>
      </Tooltip>
    );
  }

  if (usage.kind === "pending") {
    return <span className="font-mono text-xs text-subtle-foreground">…</span>;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex min-w-0 flex-col gap-1" aria-label={usageDetail(usage)} role="group">
          <span className="flex items-baseline gap-2 font-mono text-xs tabular-nums text-muted-foreground">
            <span>{usage.cost}</span>
            {usage.windowPct !== null && (
              <span className="text-subtle-foreground">5h {Math.round(usage.windowPct)}%</span>
            )}
          </span>
          {usage.windowPct !== null && <QuotaMeter percent={usage.windowPct} />}
        </div>
      </TooltipTrigger>
      <TooltipContent>{usageDetail(usage)}</TooltipContent>
    </Tooltip>
  );
}
