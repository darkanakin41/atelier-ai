import { cn } from "@/lib/utils";

export type PaneTab = {
  id: string;
  glyph: string;
};

type Props = {
  tabs: PaneTab[];
  activeTab: string;
  onSelect: (tab: string) => void;
  utility?: React.ReactNode;
};

/** Vertical glyph rail — replaces a horizontal text tab strip so the pane's
 * content keeps the full height instead of losing a row to the tab bar. */
export function PaneTabRail({ tabs, activeTab, onSelect, utility }: Props) {
  return (
    <nav
      aria-label="Sections"
      className="flex w-28 shrink-0 flex-col border-r border-border bg-muted/10 py-2"
    >
      {tabs.map((tab) => {
        const active = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onSelect(tab.id)}
            aria-current={active ? "true" : undefined}
            className={cn(
              "relative flex items-center gap-2 px-3 py-2 font-mono transition-colors",
              active ? "text-foreground" : "text-muted-foreground/40 hover:text-muted-foreground/70",
            )}
          >
            <span
              className="absolute inset-y-1.5 left-0 w-[2px] rounded-full transition-colors"
              style={active ? { backgroundColor: "var(--primary)", boxShadow: "0 0 8px var(--primary-glow)" } : undefined}
              aria-hidden="true"
            />
            <span
              aria-hidden="true"
              className="w-4 shrink-0 text-center text-[13px] leading-none"
              style={active ? { color: "var(--primary)" } : undefined}
            >
              {tab.glyph}
            </span>
            <span className="truncate text-[9px] tracking-[0.12em] uppercase">{tab.id}</span>
          </button>
        );
      })}
      <div className="flex-1" />
      {utility}
    </nav>
  );
}
