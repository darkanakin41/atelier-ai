import { Activity } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { backgroundActivitySummary } from "@/lib/backgroundActivityLabels";
import type { BackgroundSource } from "@/lib/sessionStatus";

type Props = { sources: BackgroundSource[] };

// Renders nothing when there's no background activity — callers don't need
// to gate on `sources.length` themselves (see StatusBadge).
export function BackgroundActivityBadge({ sources }: Props) {
  if (sources.length === 0) return null;
  const label = backgroundActivitySummary(sources);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={-1}
          role="img"
          aria-label={label}
          data-badge="background-activity"
          className="inline-flex items-center gap-0.5 shrink-0 text-subtle-foreground"
        >
          <Activity className="size-2.5" />
          {sources.length > 1 && <span className="text-micro font-mono leading-none">{sources.length}</span>}
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
