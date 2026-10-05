import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { IconButton } from "@/components/atoms/IconButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Props = ComponentPropsWithoutRef<typeof IconButton>;

export const TooltipIconButton = forwardRef<HTMLButtonElement, Props>(function TooltipIconButton(props, ref) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <IconButton ref={ref} {...props} />
      </TooltipTrigger>
      <TooltipContent>{props.label}</TooltipContent>
    </Tooltip>
  );
});
