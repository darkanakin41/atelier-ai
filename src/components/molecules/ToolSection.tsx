import { ChevronDown, ChevronRight } from "lucide-react";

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
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left hover:bg-muted/40"
      >
        {collapsed
          ? <ChevronRight className="size-2.5 shrink-0 text-muted-foreground/40" />
          : <ChevronDown className="size-2.5 shrink-0 text-muted-foreground/40" />
        }
        <span className="text-[9px] font-medium uppercase tracking-[0.2em] text-muted-foreground/50">
          {label}
        </span>
      </button>
      {!collapsed && (
        <div className="mb-1">
          {status === "idle" || status === "loading" ? (
            <div className="flex items-center gap-2 px-2 py-1.5">
              <svg className="size-3 animate-spin text-muted-foreground/30" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
              <span className="font-mono text-[10px] text-muted-foreground/30">Loading…</span>
            </div>
          ) : status === "error" ? (
            <p className="px-2 py-1 font-mono text-[10px] text-destructive/60" title={error ?? ""}>
              Error.
            </p>
          ) : isEmpty ? (
            <p className="px-2 py-1 font-mono text-[10px] text-muted-foreground/30">{emptyLabel}</p>
          ) : (
            <ul className="flex flex-col gap-0.5">{children}</ul>
          )}
        </div>
      )}
    </div>
  );
}
