import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  // The host the project's workspaces run on — undefined means the local
  // machine. Rendered as a small indicator next to the label so it's clear
  // at a glance which machine a project belongs to.
  host?: string;
  onOpen?: () => void;
  nested?: boolean;
};

export function WorkspaceGroupHeader({ label, count, collapsed, onToggle, host, onOpen, nested }: Props) {
  return (
    <div
      className={cn(
        "flex w-full items-center gap-1 rounded text-subtle-foreground",
        nested ? "pl-4" : "pl-2",
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        title={collapsed ? "Expand" : "Collapse"}
        className="shrink-0 rounded p-1 transition-colors hover:bg-surface-1 hover:text-foreground"
      >
        {collapsed ? <ChevronRight className="size-3 shrink-0" /> : <ChevronDown className="size-3 shrink-0" />}
      </button>
      <button
        type="button"
        onClick={onOpen}
        disabled={!onOpen}
        title={onOpen ? `Open ${label}` : undefined}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 rounded py-1 pr-2 text-left transition-colors",
          onOpen && "hover:bg-surface-1 hover:text-foreground",
        )}
      >
        <MachineIndicator host={host} className="size-2.5 shrink-0 text-subtle-foreground" />
        <Eyebrow className="truncate font-medium">{label}</Eyebrow>
        <Eyebrow className="ml-auto font-medium">{count}</Eyebrow>
      </button>
    </div>
  );
}
