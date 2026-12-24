import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { blockedSessionLabel } from "@/lib/blockedSessionLabel";
import { ariaControlsWhenExpanded } from "@/lib/disclosure";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IconButton } from "@/components/atoms/IconButton";

type Props = {
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  blockedCount?: number;
  workingCount?: number;
  // The host the project's workspaces run on — undefined means the local
  // machine. Rendered as a small indicator next to the label so it's clear
  // at a glance which machine a project belongs to.
  host?: string;
  onOpen?: () => void;
  // This project's screen is the current main view.
  current?: boolean;
  nested?: boolean;
  panelId?: string;
  // Lets the sidebar refocus this group's toggle after collapsing it via
  // ArrowLeft, since the focused row itself unmounts once the group collapses.
  toggleId?: string;
};

export function WorkspaceGroupHeader({ label, count, collapsed, onToggle, blockedCount = 0, workingCount = 0, host, onOpen, current, nested, panelId, toggleId }: Props) {
  const openRow = (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1 pr-2 text-left transition-colors",
        onOpen && "hover:bg-surface-1 hover:text-foreground",
      )}
    >
      <MachineIndicator host={host} className="size-2.5 shrink-0 text-subtle-foreground" />
      <Eyebrow className="truncate font-medium" title={onOpen ? undefined : label}>
        {label}
      </Eyebrow>
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {/* An open group shows this on its workspace rows. */}
        {collapsed && blockedCount > 0 && (
          <Eyebrow className="font-medium text-signal-amber">{blockedSessionLabel(blockedCount)}</Eyebrow>
        )}
        {workingCount > 0 && <Eyebrow className="font-medium text-pulse">{workingCount} running</Eyebrow>}
        <Eyebrow className="font-medium">{count}</Eyebrow>
      </span>
    </button>
  );

  return (
    <div
      className={cn(
        "flex w-full items-center gap-1 rounded-md text-subtle-foreground",
        nested ? "pl-4" : "pl-2",
      )}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            id={toggleId}
            icon={collapsed ? ChevronRight : ChevronDown}
            label={`${collapsed ? "Expand" : "Collapse"} ${label}`}
            size="sm"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-controls={ariaControlsWhenExpanded(collapsed, panelId)}
            className="p-1"
          />
        </TooltipTrigger>
        <TooltipContent>{collapsed ? "Expand" : "Collapse"}</TooltipContent>
      </Tooltip>
      {onOpen ? (
        <Tooltip>
          <TooltipTrigger asChild>{openRow}</TooltipTrigger>
          <TooltipContent>{`Open ${label}`}</TooltipContent>
        </Tooltip>
      ) : (
        openRow
      )}
    </div>
  );
}
