import { useEffect } from "react";
import type { SessionStatus } from "@/lib/sessionStatus";
import { useSessionStats } from "@/store/sessionStats";

export const WORKING_REFRESH_MS = 20_000;
// Claude Code appends a turn's turn_duration line only after its Stop hook —
// the very hook that flips the pane to done — so an immediate read would
// usually miss it.
export const SETTLE_REFRESH_MS = 1_500;

// Event-driven: one read per status change (turn start/end, blocked), plus a
// slow interval only while the agent is working. No polling at rest.
export function useSessionStatsRefresh(
  claudeSessionId: string | undefined,
  remoteHost: string | undefined,
  status: SessionStatus,
  configDir?: string,
) {
  const refresh = useSessionStats((s) => s.refresh);
  useEffect(() => {
    if (!claudeSessionId) return;
    const run = () => void refresh(claudeSessionId, remoteHost, configDir);
    if (status !== "working") {
      const t = setTimeout(run, SETTLE_REFRESH_MS);
      return () => clearTimeout(t);
    }
    run();
    const t = setInterval(run, WORKING_REFRESH_MS);
    return () => clearInterval(t);
  }, [claudeSessionId, remoteHost, status, configDir, refresh]);
}
