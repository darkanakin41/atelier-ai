import { StatusDot, type StatusDotSize } from "@/components/atoms/StatusDot";
import { BackgroundActivityBadge } from "@/components/atoms/BackgroundActivityBadge";
import { ScheduledBadge } from "@/components/atoms/ScheduledBadge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { statusDescription, type BackgroundSource, type SessionStatus } from "@/lib/sessionStatus";

type Props = {
  status: SessionStatus;
  exitCode?: number;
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
export function StatusBadge({ status, exitCode, backgroundActivity = [], scheduled, size }: Props) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={-1} data-badge="status" className="inline-flex shrink-0 items-center">
            <StatusDot status={status} exitCode={exitCode} size={size} />
          </span>
        </TooltipTrigger>
        <TooltipContent>{statusDescription(status, exitCode)}</TooltipContent>
      </Tooltip>
      <BackgroundActivityBadge sources={status === "working" ? [] : backgroundActivity} />
      <ScheduledBadge scheduled={scheduled} />
    </span>
  );
}
