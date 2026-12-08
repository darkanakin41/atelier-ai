import { useEffect, useMemo, useState } from "react";
import { readLocalRateLimits, readRemoteRateLimits, resolveRateLimit } from "@/lib/rateLimits";
import type { AccountTarget } from "@/lib/liveSessions";

export const WINDOW_POLL_MS = 60_000;
const WINDOW_TIMEOUT_MS = 15_000;

// The used share of each login's 5-hour subscription window, keyed by
// accountWindowKey. null: the login has no window (API key) or the read failed.
export function useFiveHourWindows(accounts: AccountTarget[]): Record<string, number | null> {
  const [byKey, setByKey] = useState<Record<string, number | null>>({});
  const signature = accounts.map((a) => a.key).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useMemo(() => accounts, [signature]);

  useEffect(() => {
    if (stable.length === 0) return;
    let cancelled = false;
    const readAll = () => {
      for (const account of stable) {
        const read = account.host
          ? readRemoteRateLimits(account.host, account.configDir)
          : readLocalRateLimits(account.configDir);
        void resolveRateLimit(read, WINDOW_TIMEOUT_MS).then((status) => {
          if (cancelled) return;
          const percent = status.status === "available" ? (status.fiveHour?.percent ?? null) : null;
          setByKey((current) => ({ ...current, [account.key]: percent }));
        });
      }
    };
    readAll();
    const timer = setInterval(readAll, WINDOW_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [stable]);

  return byKey;
}
