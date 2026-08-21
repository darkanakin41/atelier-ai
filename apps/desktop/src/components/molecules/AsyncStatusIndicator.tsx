import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { parseError } from "@/lib/error";
import { cn } from "@/lib/utils";

type Props = {
  status: "loading" | "error";
  error?: unknown;
  className?: string;
};

export function AsyncStatusIndicator({ status, error, className }: Props) {
  if (status === "loading") {
    return (
      <div className={cn("flex items-center gap-2 px-3 py-2", className)}>
        <LoadingSpinner className="size-3" />
        <span className="font-mono text-micro text-subtle-foreground">Loading…</span>
      </div>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <p tabIndex={0} className={cn("px-3 py-2 font-mono text-micro text-destructive", className)}>
          Error.
        </p>
      </TooltipTrigger>
      <TooltipContent>{error != null ? parseError(error) : ""}</TooltipContent>
    </Tooltip>
  );
}
