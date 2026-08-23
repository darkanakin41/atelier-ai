import type { ReactNode } from "react";

type Props = {
  title: string;
  children: ReactNode;
};

// Shared wrapper for the Dashboard's stacked bands (Needs you, Running now,
// Pick up where you left off) — one heading style, one row-list layout.
export function DashboardBand({ title, children }: Props) {
  return (
    <div className="mb-6">
      <h3 className="mb-2 font-mono text-micro font-medium tracking-[0.2em] text-subtle-foreground uppercase">
        {title}
      </h3>
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  );
}
