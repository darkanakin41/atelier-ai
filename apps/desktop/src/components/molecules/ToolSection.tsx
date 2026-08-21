import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Props = {
  label: string;
  status: "idle" | "loading" | "done" | "error";
  error?: string | null;
  collapsed: boolean;
  isEmpty: boolean;
  emptyLabel: string;
  onToggle: () => void;
  children: React.ReactNode;
};

export function ToolSection({ label, status, error, collapsed, isEmpty, emptyLabel, onToggle, children }: Props) {
  return (
    <ConsoleCard>
      <ConsoleCardHeader label={label} collapsed={collapsed} onToggle={onToggle} />
      {!collapsed && (
        <div>
          {status === "idle" || status === "loading" ? (
            <div className="flex items-center gap-2 border-t border-border/60 px-3 py-2">
              <LoadingSpinner className="size-3" />
              <span className="font-mono text-micro text-subtle-foreground">Loading…</span>
            </div>
          ) : status === "error" ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <p tabIndex={0} className="border-t border-border/60 px-3 py-2 font-mono text-micro text-destructive">
                  Error.
                </p>
              </TooltipTrigger>
              <TooltipContent>{error ?? ""}</TooltipContent>
            </Tooltip>
          ) : isEmpty ? (
            <p className="border-t border-border/60 px-3 py-2 font-mono text-micro text-subtle-foreground">{emptyLabel}</p>
          ) : (
            <ul className="flex flex-col">{children}</ul>
          )}
        </div>
      )}
    </ConsoleCard>
  );
}
