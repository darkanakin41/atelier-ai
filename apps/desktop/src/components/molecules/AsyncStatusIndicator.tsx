import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { FocusableTooltipTarget } from "@/components/atoms/FocusableTooltipTarget";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { parseError } from "@/lib/error";
import { cn } from "@/lib/utils";

type Props = {
  status: "loading" | "error";
  error?: unknown;
  className?: string;
  // Renders a "Retry" action next to the error message when the caller has
  // one available — omitted (not just no-op) when there's nothing to retry.
  onRetry?: () => void;
  retryDisabled?: boolean;
  /** What failed to load, e.g. "diff" → "Couldn't load diff — …". */
  subject?: string;
};

export function AsyncStatusIndicator({ status, error, className, onRetry, retryDisabled, subject }: Props) {
  if (status === "loading") {
    return (
      <div className={cn("flex items-center gap-2 px-3 py-2", className)}>
        <LoadingSpinner className="size-3" />
        <span className="font-mono text-micro text-subtle-foreground">Loading…</span>
      </div>
    );
  }

  const message = error != null ? parseError(error) : null;
  // Only the first line is shown inline — a multi-line stack trace would
  // otherwise blow out the layout. The full message is still reachable via
  // the tooltip below for anyone who needs it.
  const firstLine = message?.split("\n")[0]?.trim() || null;
  const failed = subject ? `Couldn't load ${subject}` : "Couldn't load";
  const headline = firstLine ? `${failed} — ${firstLine}` : `${failed}.`;

  return (
    <div className={cn("flex items-center gap-2 px-3 py-2", className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <FocusableTooltipTarget className="min-w-0 flex-1 truncate font-mono text-micro text-destructive">
            {headline}
          </FocusableTooltipTarget>
        </TooltipTrigger>
        <TooltipContent>{message ?? ""}</TooltipContent>
      </Tooltip>
      {onRetry && (
        <Button variant="ghost" size="xs" onClick={onRetry} disabled={retryDisabled}>
          Retry
        </Button>
      )}
    </div>
  );
}
