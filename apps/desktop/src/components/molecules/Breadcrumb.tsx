import { Fragment } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export type BreadcrumbSegment = {
  label: string;
  onClick?: () => void;
};

type Props = {
  segments: BreadcrumbSegment[];
  className?: string;
};

// Project > Workspace > Session style trail. Every non-current segment with
// an onClick is a clickable button; the last segment (and any segment
// without an onClick) renders as plain text.
export function Breadcrumb({ segments, className }: Props) {
  return (
    <nav aria-label="Breadcrumb" className={cn("flex min-w-0 items-center gap-1", className)}>
      {segments.map((segment, index) => {
        const isLast = index === segments.length - 1;
        return (
          <Fragment key={index}>
            {index > 0 && <ChevronRight className="size-3 shrink-0 text-subtle-foreground" aria-hidden="true" />}
            {segment.onClick && !isLast ? (
              <button
                type="button"
                onClick={segment.onClick}
                title={segment.label}
                className="relative truncate px-1 py-1 font-mono text-xs text-subtle-foreground transition-colors after:absolute after:content-[''] after:-inset-x-0.5 after:-inset-y-1.5 hover:text-foreground"
              >
                {segment.label}
              </button>
            ) : (
              <span
                aria-current={isLast ? "page" : undefined}
                title={segment.label}
                className={cn(
                  "truncate font-mono text-xs",
                  isLast ? "font-semibold text-foreground" : "text-subtle-foreground",
                )}
              >
                {segment.label}
              </span>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}
