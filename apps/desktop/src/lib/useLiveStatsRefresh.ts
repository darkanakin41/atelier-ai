import { useEffect, useMemo } from "react";
import { useSessionStats } from "@/store/sessionStats";
import { WORKING_REFRESH_MS } from "@/lib/useSessionStatsRefresh";
import type { StatsTarget } from "@/lib/liveSessions";

// Only the active workspace's panes refresh their own stats, so Home reads
// every live session once on show and keeps the working ones fresh.
export function useLiveStatsRefresh(targets: StatsTarget[]) {
  const refresh = useSessionStats((s) => s.refresh);
  const signature = targets
    .map((t) => `${t.statsId}|${t.host ?? ""}|${t.configDir ?? ""}|${t.working ? 1 : 0}`)
    .join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useMemo(() => targets, [signature]);

  useEffect(() => {
    for (const t of stable) void refresh(t.statsId, t.host, t.configDir);
    const working = stable.filter((t) => t.working);
    if (working.length === 0) return;
    const timer = setInterval(() => {
      for (const t of working) void refresh(t.statsId, t.host, t.configDir);
    }, WORKING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [stable, refresh]);
}
