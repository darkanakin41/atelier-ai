import { cn } from "@/lib/utils";
import { Chip } from "@/components/atoms/Chip";

export type PaneTab = {
  id: string;
  glyph: string;
  badge?: number;
};

type Props = {
  tabs: PaneTab[];
  activeTab: string;
  onSelect: (tab: string) => void;
  utility?: React.ReactNode;
};

/** Horizontal segmented tab bar across the top of a panel — active tab gets
 * a filled pill background, matching the flat active-row style used
 * elsewhere (Sidebar, WorkspaceRow). */
export function PaneTabRail({ tabs, activeTab, onSelect, utility }: Props) {
  return (
    <nav
      aria-label="Sections"
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-muted/10 px-2 py-1.5"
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
              "flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-mono text-micro tracking-[0.03em] uppercase transition-colors",
              active
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-surface-1 hover:text-foreground",
            )}
          >
            <span
              aria-hidden="true"
              className="text-xs leading-none"
              style={active ? { color: "var(--primary)" } : undefined}
            >
              {tab.glyph}
            </span>
            <span className="truncate">{tab.id}</span>
            {!!tab.badge && (
              <Chip
                data-testid="pane-tab-badge"
                tone="neutral"
                variant="outline"
                size="2xs"
                className="font-mono tabular-nums"
                aria-label={`${tab.badge} changed`}
              >
                {tab.badge}
              </Chip>
            )}
          </button>
        );
      })}
      <div className="flex-1" />
      {utility}
    </nav>
  );
}
