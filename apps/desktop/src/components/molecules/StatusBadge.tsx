import { StatusDot, type StatusDotSize } from "@/components/atoms/StatusDot";
import { BackgroundActivityBadge } from "@/components/atoms/BackgroundActivityBadge";
import { ScheduledBadge } from "@/components/atoms/ScheduledBadge";
import type { BackgroundSource, SessionStatus } from "@/lib/sessionStatus";

type Props = {
  status: SessionStatus;
  backgroundActivity?: BackgroundSource[];
  scheduled?: boolean;
  size?: StatusDotSize;
};

// Layers the primary status dot with two independent modifiers —
// background activity and a scheduled wakeup — each visible on its own so a
// session can show any combination without the primary status having to
// encode it. Background activity is suppressed while `status === "working"`:
// the primary dot already pulses for "actively doing something," so a
// modifier for the same idea would be redundant, not additive — `scheduled`
// has no such overlap with any primary status and is always shown.
export function StatusBadge({ status, backgroundActivity = [], scheduled, size }: Props) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <StatusDot status={status} size={size} />
      <BackgroundActivityBadge sources={status === "working" ? [] : backgroundActivity} />
      <ScheduledBadge scheduled={scheduled} />
    </span>
  );
}
