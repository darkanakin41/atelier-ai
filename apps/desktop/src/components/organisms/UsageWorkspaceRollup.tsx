import { fmtCost, type WorkspaceCost } from "@/lib/usage";

export function UsageWorkspaceRollup({ rollup, selected, onSelect }: {
  rollup: WorkspaceCost[];
  selected: string | null;
  onSelect: (label: string | null) => void;
}) {
  const maxCost = Math.max(1, ...rollup.map((r) => r.cost));

  return (
    <div className="flex flex-col gap-2">
      <span className="font-mono text-micro tracking-[0.1em] text-muted-foreground uppercase">Cost by workspace</span>
      <div className="flex flex-col gap-1.5">
        {rollup.map((r) => {
          const pct = (r.cost / maxCost) * 100;
          const isSelected = selected === r.label;
          const content = (
            <>
              <span className="w-28 shrink-0 truncate font-mono text-xs text-foreground">{r.label}</span>
              <span className="relative h-4 flex-1 overflow-hidden rounded-sm bg-border/30">
                <span
                  className="absolute inset-y-0 left-0 rounded-sm"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: "var(--primary-dim)",
                    opacity: !selected || isSelected ? 1 : 0.35,
                  }}
                />
              </span>
              <span className="w-16 shrink-0 text-right font-mono text-xs tabular-nums text-foreground">{fmtCost(r.cost)}</span>
            </>
          );
          // The "Other" bucket folds several real workspaces together, so it
          // isn't a valid single filter target — render it as a plain (non-
          // interactive) row rather than a clickable bar.
          if (r.isOther) {
            return (
              <div key={r.label} className="flex items-center gap-2 px-1 py-0.5" title="Combined cost of workspaces outside the top 8">
                {content}
              </div>
            );
          }
          return (
            <button
              key={r.label}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(isSelected ? null : r.label)}
              className="flex items-center gap-2 rounded-sm px-1 py-0.5 text-left hover:bg-muted/40"
            >
              {content}
            </button>
          );
        })}
      </div>
    </div>
  );
}
