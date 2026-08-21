import { Server } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Props = {
  host: string;
  className?: string;
};

export function RemoteHostIcon({ host, className }: Props) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>
          <Server className={className ?? "size-3 shrink-0 text-subtle-foreground"} />
        </span>
      </TooltipTrigger>
      <TooltipContent>{host}</TooltipContent>
    </Tooltip>
  );
}
