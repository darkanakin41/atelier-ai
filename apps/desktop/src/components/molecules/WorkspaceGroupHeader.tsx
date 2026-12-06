import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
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
  // "2 blocked · 1 running" rollup for the project's sessions.
  rollup?: string;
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

export function WorkspaceGroupHeader({ label, count, collapsed, onToggle, rollup, host, onOpen, current, nested, panelId, toggleId }: Props) {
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
      {rollup && (
        <Eyebrow className="ml-auto shrink-0 font-medium text-signal-amber">
          {rollup}
        </Eyebrow>
      )}
      <Eyebrow className={cn("font-medium", !rollup && "ml-auto")}>{count}</Eyebrow>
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
