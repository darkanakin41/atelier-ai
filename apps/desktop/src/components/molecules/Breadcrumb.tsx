import { Fragment } from "react";
import { ChevronRight, MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Chip } from "@/components/atoms/Chip";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type BreadcrumbSegment = {
  label: string;
  onClick?: () => void;
};

type Props = {
  segments: BreadcrumbSegment[];
  className?: string;
  // Collapses every segment before the last two into a "…" menu when the trail
  // is longer than three, so the workspace and session (the two the user
  // navigates by) always survive a narrow header. Off by default for plain trails.
  collapseMiddle?: boolean;
  // The machine the destination runs on, rendered as a chip at the end.
  machine?: { label: string; host?: string };
};

function segmentClass(isLast: boolean): string {
  return cn("truncate font-mono text-xs", isLast ? "font-semibold text-foreground" : "text-subtle-foreground");
}

export function Breadcrumb({ segments, className, collapseMiddle = false, machine }: Props) {
  const collapsed = collapseMiddle && segments.length > 3 ? segments.slice(0, -2) : [];
  const visible = collapsed.length > 0 ? segments.slice(-2) : segments;

  function renderSegment(segment: BreadcrumbSegment, isLast: boolean) {
    return segment.onClick && !isLast ? (
      <button
        type="button"
        onClick={segment.onClick}
        title={segment.label}
        className={cn(segmentClass(false), "relative truncate px-1 py-1 transition-colors after:absolute after:content-[''] after:-inset-x-0.5 after:-inset-y-1.5 hover:text-foreground")}
      >
        {segment.label}
      </button>
    ) : (
      <span aria-current={isLast ? "page" : undefined} title={segment.label} className={cn(segmentClass(isLast), "px-1 py-1")}>
        {segment.label}
      </span>
    );
  }

  return (
    <nav aria-label="Breadcrumb" className={cn("flex min-w-[8rem] max-w-full items-center gap-1 overflow-hidden", className)}>
      {collapsed.length > 0 && (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Show full location"
                title={collapsed.map((s) => s.label).join(" › ")}
                className="relative flex size-6 shrink-0 items-center justify-center rounded-md text-subtle-foreground transition-colors hover:bg-surface-1 hover:text-foreground focus-ring"
              >
                <MoreHorizontal className="size-3.5" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {collapsed.map((segment, index) => (
                <DropdownMenuItem
                  key={index}
                  disabled={!segment.onClick}
                  onSelect={() => segment.onClick?.()}
                >
                  {segment.label}
                </DropdownMenuItem>
              ))}
              {collapsed.some((s) => s.onClick) && <DropdownMenuSeparator />}
            </DropdownMenuContent>
          </DropdownMenu>
          <ChevronRight className="size-3 shrink-0 text-subtle-foreground" aria-hidden="true" />
        </>
      )}
      {visible.map((segment, index) => {
        const isLast = index === visible.length - 1;
        return (
          <Fragment key={`${segment.label}-${index}`}>
            {index > 0 && <ChevronRight className="size-3 shrink-0 text-subtle-foreground" aria-hidden="true" />}
            {renderSegment(segment, isLast)}
          </Fragment>
        );
      })}
      {machine && (
        <>
          <ChevronRight className="size-3 shrink-0 text-subtle-foreground" aria-hidden="true" />
          <Chip tone="neutral" variant="outline" className="min-w-0 gap-1 font-mono text-xs text-subtle-foreground">
            <MachineIndicator host={machine.host} className="size-3 shrink-0" decorative />
            <span className="truncate">{machine.label}</span>
          </Chip>
        </>
      )}
    </nav>
  );
}
