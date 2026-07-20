import { useEffect, useState } from "react";
import { readLocalUsage, computeUsageWarning, type UsageWarning } from "@/lib/usage";

const NONE: UsageWarning = { level: "none", percentOfPeak: 0, todayTokens: 0, peakTokens: 0 };

// Only the local machine's usage matters for a launch decision made on this
// machine — a remote host's usage reflects a different machine's limits.
export function useUsageWarning(): UsageWarning {
  const [warning, setWarning] = useState<UsageWarning>(NONE);

  useEffect(() => {
    let cancelled = false;
    readLocalUsage()
      .then((stats) => {
        if (!cancelled) setWarning(computeUsageWarning(stats.days, Date.now()));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return warning;
}
