import type { ComponentPropsWithRef } from "react";
import { BackLink } from "@/components/atoms/BackLink";
import { cn } from "@/lib/utils";

type Props = ComponentPropsWithRef<"div"> & {
  onBack?: () => void;
  /** The page fits the window and scrolls inside its own panes. */
  fill?: boolean;
};

/** The one frame of every titled page, so that all titles start at the same left edge. */
export function PageFrame({ onBack, fill, className, children, ...props }: Props) {
  return (
    <div
      className={cn(
        // The gutter is reserved on pages that do not scroll too, or centering would shift by its width.
        "relative h-full w-full [scrollbar-gutter:stable]",
        fill ? "overflow-hidden" : "overflow-y-auto",
        className,
      )}
      {...props}
    >
      <div className={cn("mx-auto flex w-full max-w-[100rem] flex-col px-7 py-6", fill && "h-full")}>
        {onBack && <BackLink onClick={onBack} />}
        {children}
      </div>
    </div>
  );
}
