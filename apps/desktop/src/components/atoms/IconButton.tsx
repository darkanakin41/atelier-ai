import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type IconButtonSize = "xs" | "sm" | "md" | "lg";

type Props = {
  icon: LucideIcon;
  label: string;
  size?: IconButtonSize;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title" | "aria-label">;

const SIZE_STYLES: Record<IconButtonSize, { box: string; icon: string }> = {
  xs: { box: "p-0.5 text-subtle-foreground hover:bg-surface-1 hover:text-foreground", icon: "size-2.5" },
  sm: { box: "p-0.5 text-subtle-foreground hover:bg-surface-1 hover:text-foreground", icon: "size-3" },
  md: { box: "flex size-6 items-center justify-center text-muted-foreground hover:bg-surface-1 hover:text-foreground", icon: "size-3" },
  lg: { box: "flex size-7 items-center justify-center text-muted-foreground hover:bg-surface-1 hover:text-foreground", icon: "size-4" },
};

export const IconButton = forwardRef<HTMLButtonElement, Props>(function IconButton(
  { icon: Icon, label, size = "xs", className, ...rest },
  ref,
) {
  const { box, icon } = SIZE_STYLES[size];
  return (
    <button
      ref={ref}
      type="button"
      title={label}
      aria-label={label}
      className={cn(
        "shrink-0 rounded transition-colors disabled:opacity-30 disabled:hover:bg-transparent",
        box,
        className,
      )}
      {...rest}
    >
      <Icon className={icon} />
    </button>
  );
});
