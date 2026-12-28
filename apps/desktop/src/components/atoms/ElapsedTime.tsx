import { fmtDuration } from "@/lib/sessionStats";
import { useNow } from "@/lib/useNow";

/** Counts up by itself, so that only this text is drawn again each second. */
export function ElapsedTime({ since }: { since: number }) {
  return <>{fmtDuration(Math.max(0, useNow(1_000) - since))}</>;
}
