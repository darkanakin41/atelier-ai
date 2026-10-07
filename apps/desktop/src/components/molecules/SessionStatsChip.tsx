import { Chip } from "@/components/atoms/Chip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { compactStatsParts, contextTone, statsBreakdown, statsBreakdownText, type SessionStats } from "@/lib/sessionStats";
import { useSessionStatsSummary } from "@/lib/useSessionStatsSummary";

type Props = {
  stats: SessionStats;
  working: boolean;
  className?: string;
};

export function SessionStatsChip({ stats, working, className }: Props) {
  const summary = useSessionStatsSummary(stats, working);
  const breakdown = statsBreakdown(summary);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={-1} data-badge="session-stats" className={cn("shrink-0 items-center", className)}>
          <Chip
            tone={summary.context ? contextTone(summary.context.pct) : "neutral"}
            variant="text"
            className="font-mono tabular-nums"
          >
            {compactStatsParts(summary).join(" · ")}
          </Chip>
          <span className="sr-only">{statsBreakdownText(summary, ", ")}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 font-mono text-micro">
          {breakdown.map((r) => (
            <div key={r.label} className="contents">
              <dt className="opacity-70">{r.label}</dt>
              <dd className="tabular-nums">{r.value}</dd>
            </div>
          ))}
        </dl>
      </TooltipContent>
    </Tooltip>
  );
}
