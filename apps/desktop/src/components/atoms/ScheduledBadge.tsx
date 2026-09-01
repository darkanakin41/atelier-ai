import { AlarmClock } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Props = { scheduled?: boolean };

// Renders nothing when not scheduled — callers don't need to gate on
// `scheduled` themselves (see StatusBadge).
export function ScheduledBadge({ scheduled }: Props) {
  if (!scheduled) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={-1}
          role="img"
          aria-label="Scheduled to resume"
          data-badge="scheduled"
          className="inline-flex items-center shrink-0 text-subtle-foreground"
        >
          <AlarmClock className="size-2.5" />
        </span>
      </TooltipTrigger>
      <TooltipContent>Scheduled to resume</TooltipContent>
    </Tooltip>
  );
}
