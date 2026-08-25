// Thresholds match RATE_LIMIT_APPROACHING_PCT/RATE_LIMIT_EXHAUSTED_PCT's
// spirit (lib/rateLimits.ts) but are fixed per the Usage view's quota tile
// spec, independent of those constants.
function meterColor(pct: number): string {
  if (pct >= 95) return "var(--primary)";
  if (pct >= 70) return "var(--signal-amber)";
  return "var(--pulse)";
}

/** A 3px quota meter, colored green/amber/red by how close `percent` is to exhausted. */
export function QuotaMeter({ percent }: { percent: number }) {
  const pct = Math.max(0, Math.min(100, percent));
  return (
    <div
      role="progressbar"
      aria-label="Quota used"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-[3px] w-full overflow-hidden rounded-full bg-border/50"
    >
      <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: meterColor(pct) }} />
    </div>
  );
}
