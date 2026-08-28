import { useId } from "react";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";

type Props = {
  label: string;
  status: "idle" | "loading" | "done" | "error";
  error?: string | null;
  collapsed: boolean;
  isEmpty: boolean;
  emptyLabel: string;
  onToggle: () => void;
  onRetry?: () => void;
  children: React.ReactNode;
};

export function ToolSection({ label, status, error, collapsed, isEmpty, emptyLabel, onToggle, onRetry, children }: Props) {
  const panelId = useId();
  return (
    <ConsoleCard>
      <ConsoleCardHeader label={label} collapsed={collapsed} onToggle={onToggle} panelId={panelId} />
      {!collapsed && (
        <div id={panelId}>
          {status === "idle" || status === "loading" ? (
            <AsyncStatusIndicator status="loading" className="border-t border-border/60" />
          ) : status === "error" ? (
            <AsyncStatusIndicator status="error" error={error} onRetry={onRetry} className="border-t border-border/60" />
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
