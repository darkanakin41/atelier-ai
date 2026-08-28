import { forwardRef } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { FLAGGED_COLOR } from "@/lib/flagColors";

type Props = React.ComponentPropsWithoutRef<"button"> & {
  icon: LucideIcon;
  label: string;
  active?: boolean;
};

export const OverflowMenuItem = forwardRef<HTMLButtonElement, Props>(function OverflowMenuItem(
  { icon: Icon, label, active = false, className, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      data-active={active}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition-colors hover:bg-surface-1",
        active ? FLAGGED_COLOR : "text-muted-foreground hover:text-foreground",
        className,
      )}
      {...rest}
    >
      <Icon className="size-3" />
      {label}
    </button>
  );
});
