import { Server } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Props = {
  host: string;
  className?: string;
  // The caller already shows the host as text, so the icon stays silent.
  decorative?: boolean;
};

export function RemoteHostIcon({ host, className, decorative }: Props) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>
          <Server
            className={className ?? "size-3 shrink-0 text-subtle-foreground"}
            {...(decorative ? {} : { role: "img", "aria-label": host })}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent>{host}</TooltipContent>
    </Tooltip>
  );
}
