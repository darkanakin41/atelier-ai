import { Chip } from "@/components/atoms/Chip";
import { contextTone, statsBreakdownText, statusBarStatsParts, type SessionStats } from "@/lib/sessionStats";
import { useSessionStatsSummary } from "@/lib/useSessionStatsSummary";

type Props = {
  stats: SessionStats;
  working: boolean;
};

export function StatusBarSessionStats({ stats, working }: Props) {
  const summary = useSessionStatsSummary(stats, working);
  return (
    <Chip
      data-testid="status-bar-session-stats"
      tone={summary.context ? contextTone(summary.context.pct) : "neutral"}
      variant="text"
      className="tabular-nums"
      title={statsBreakdownText(summary, "\n")}
    >
      {statusBarStatsParts(summary).join(" · ")}
    </Chip>
  );
}
