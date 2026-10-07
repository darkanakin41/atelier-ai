import { useNow } from "@/lib/useNow";
import { summarizeSessionStats, type SessionStats, type SessionStatsSummary } from "@/lib/sessionStats";

// Ticks every second only while a turn can be running (its timer is shown);
// at rest only the coarse session age moves.
export function useSessionStatsSummary(stats: SessionStats, working: boolean): SessionStatsSummary {
  const now = useNow(working ? 1_000 : 30_000);
  return summarizeSessionStats(stats, now, working);
}
