import { Server } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FocusableTooltipTarget } from "@/components/atoms/FocusableTooltipTarget";

type Props = {
  host: string;
  className?: string;
};

export function RemoteHostIcon({ host, className }: Props) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <FocusableTooltipTarget>
          <Server className={className ?? "size-3 shrink-0 text-subtle-foreground"} />
        </FocusableTooltipTarget>
      </TooltipTrigger>
      <TooltipContent>{host}</TooltipContent>
    </Tooltip>
  );
}
