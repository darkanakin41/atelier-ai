import { useId, type ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Props = ComponentProps<typeof Button> & {
  /** Why the button is disabled, shown under it while it is — a disabled
   *  button gets no hover, so a tooltip/title would never surface. */
  disabledReason?: string | null;
  containerClassName?: string;
};

export function ButtonWithReason({ disabled, disabledReason, containerClassName, ...props }: Props) {
  const hintId = useId();
  const showReason = !!disabled && !!disabledReason;
  return (
    <div className={cn("flex flex-col gap-1", containerClassName)}>
      <Button {...props} disabled={disabled} aria-describedby={showReason ? hintId : undefined} />
      {showReason && (
        <p id={hintId} className="font-mono text-micro text-subtle-foreground">
          {disabledReason}
        </p>
      )}
    </div>
  );
}
