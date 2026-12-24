import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type IconButtonSize = "xs" | "sm" | "md" | "lg";

type Props = {
  icon: LucideIcon;
  label: string;
  size?: IconButtonSize;
  // Small indicator dot (e.g. "there's something new here") anchored to the
  // button's top-right corner.
  dot?: boolean;
  // Marks the button as representing the currently-open screen (e.g. the
  // Dashboard/Settings buttons in the header) — styled distinctly from hover
  // and exposed via aria-current, since these navigate to a screen rather
  // than toggle (aria-pressed would wrongly promise the click un-presses it).
  active?: boolean;
  // Marks the button as a pressed toggle (e.g. a search option like
  // case-sensitive/regex, or a view-mode switch) — same distinct styling as
  // `active`, but exposed via aria-pressed since clicking it toggles state
  // rather than navigating. Mutually exclusive with `active`.
  pressed?: boolean;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title" | "aria-label">;

// xs/sm draw a smaller, quieter icon in the same 24px box as md (WCAG 2.5.8).
// The focus outline is inset because these sit in tight, clipping containers.
const QUIET_BOX = "inline-flex size-6 items-center justify-center text-subtle-foreground hover:bg-surface-1 hover:text-foreground focus-ring";

const SIZE_STYLES: Record<IconButtonSize, { box: string; icon: string }> = {
  xs: { box: QUIET_BOX, icon: "size-2.5" },
  sm: { box: QUIET_BOX, icon: "size-3" },
  md: { box: "flex size-6 items-center justify-center text-muted-foreground hover:bg-surface-1 hover:text-foreground", icon: "size-3" },
  lg: { box: "flex size-7 items-center justify-center text-muted-foreground hover:bg-surface-1 hover:text-foreground", icon: "size-4" },
};

export const IconButton = forwardRef<HTMLButtonElement, Props>(function IconButton(
  { icon: Icon, label, size = "xs", dot, active, pressed, className, ...rest },
  ref,
) {
  const { box, icon } = SIZE_STYLES[size];
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      aria-current={active ? "true" : undefined}
      aria-pressed={pressed !== undefined ? pressed : undefined}
      className={cn(
        "relative shrink-0 rounded-md transition-colors disabled:opacity-30 disabled:hover:bg-transparent",
        box,
        (active || pressed) && "bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary",
        className,
      )}
      {...rest}
    >
      <Icon className={icon} />
      {dot && <span aria-hidden="true" className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary" />}
    </button>
  );
});
