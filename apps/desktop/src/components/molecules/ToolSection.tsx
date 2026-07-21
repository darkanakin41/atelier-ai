import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";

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
              <span className="font-mono text-[10px] text-muted-foreground/30">Loading…</span>
            </div>
          ) : status === "error" ? (
            <p className="border-t border-border/60 px-3 py-2 font-mono text-[10px] text-destructive/60" title={error ?? ""}>
              Error.
            </p>
          ) : isEmpty ? (
            <p className="border-t border-border/60 px-3 py-2 font-mono text-[10px] text-muted-foreground/30">{emptyLabel}</p>
          ) : (
            <ul className="flex flex-col">{children}</ul>
          )}
        </div>
      )}
    </ConsoleCard>
  );
}
