import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type Props = {
  title: string;
  children: ReactNode;
  className?: string;
};

// Shared wrapper for the Dashboard's stacked bands (Needs you, Projects,
// Running now, …) — one heading style, one row-list layout.
export function DashboardBand({ title, children, className }: Props) {
  return (
    <div className={cn("mb-6", className)}>
      <h3 className="mb-2 font-mono text-xs font-medium tracking-[0.2em] text-subtle-foreground uppercase">
        {title}
      </h3>
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  );
}
