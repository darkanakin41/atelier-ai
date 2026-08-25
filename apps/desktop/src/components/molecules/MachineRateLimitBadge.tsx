import { tightestWindow, rateLimitLevel, formatResetsAt, RATE_LIMIT_TONE, type RateLimitStatus } from "@/lib/rateLimits";
import { Chip } from "@/components/atoms/Chip";

/** One machine's real Claude quota, when the OAuth usage endpoint has anything to show. Silent when unavailable — this is a bonus signal, not a required one. */
export function MachineRateLimitBadge({ label, status }: { label: string; status: RateLimitStatus | null }) {
  const tightest = status ? tightestWindow(status) : null;
  if (tightest === null) return null;

  const pct = Math.round(tightest.percent ?? 0);
  const reset = formatResetsAt(tightest.resetsAt);
  const resetText = reset ? ` · resets ${reset}` : "";
  const level = rateLimitLevel(tightest) ?? "ok";

  return (
    <Chip
      tone={RATE_LIMIT_TONE[level]}
      variant="text"
      size="sm"
      className="font-mono"
      title={`${label}: ${pct}% of Claude rate-limit window${resetText}`}
    >
      {label}: {pct}%{resetText}
    </Chip>
  );
}
