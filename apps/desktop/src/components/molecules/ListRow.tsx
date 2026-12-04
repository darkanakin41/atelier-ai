import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type ListRowDensity = "dense" | "default" | "comfortable";

type Props = {
  leading?: ReactNode;
  children: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  active?: boolean;
  density?: ListRowDensity;
  className?: string;
  ariaLabel?: string;
  "data-testid"?: string;
};

const HEIGHT: Record<ListRowDensity, string> = {
  dense: "h-6",
  default: "h-8",
  comfortable: "h-10",
};

export function ListRow({
  leading,
  children,
  trailing,
  onClick,
  active = false,
  density = "default",
  className,
  ariaLabel,
  "data-testid": testId,
}: Props) {
  const classes = cn(
    "flex w-full items-center gap-2 rounded-md px-3 text-left transition-colors focus-ring",
    HEIGHT[density],
    "hover:bg-surface-2",
    active ? "bg-muted text-foreground" : "text-muted-foreground",
    className,
  );

  const content = (
    <>
      {leading}
      {children}
      {trailing != null ? <span className="ml-auto flex min-w-0">{trailing}</span> : null}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        data-testid={testId}
        className={classes}
      >
        {content}
      </button>
    );
  }

  return (
    <div aria-label={ariaLabel} data-testid={testId} className={classes}>
      {content}
    </div>
  );
}
