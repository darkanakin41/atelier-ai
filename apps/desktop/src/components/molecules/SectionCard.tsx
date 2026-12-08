import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Props = {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
};

/** A bordered card with a titled header row and an optional action on its right. */
export function SectionCard({ title, actions, children, className }: Props) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={cn("overflow-hidden rounded-lg border border-border bg-card", className)}>
      <div className="flex min-h-12 items-center gap-2 border-b border-border px-4 py-2">
        <h3 id={titleId} className="min-w-0 flex-1 truncate text-sm font-semibold">
          {title}
        </h3>
        {actions}
      </div>
      {children}
    </section>
  );
}
