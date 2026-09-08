import { useRef } from "react";
import { cn } from "@/lib/utils";
import { Chip } from "@/components/atoms/Chip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export type PaneTab = {
  id: string;
  glyph: string;
  badge?: number;
  // Overrides the displayed text when it must differ from `id` (e.g. an internal id
  // kept stable for existing state/wiring while the user-facing label changes, #336).
  label?: string;
};

type Props = {
  tabs: PaneTab[];
  activeTab: string;
  onSelect: (tab: string) => void;
  utility?: React.ReactNode;
  /** Below ~260px the panel can't fit full labels — collapse to glyph-only
   * tabs (label moves into a tooltip) instead of scrolling them off-screen. */
  collapsed?: boolean;
};

/** Horizontal segmented tab bar across the top of a panel — active tab gets
 * a filled pill background, matching the flat active-row style used
 * elsewhere (Sidebar, WorkspaceRow). Implements the ARIA tabs pattern
 * (role="tablist"/"tab", roving tabindex, Left/Right arrow movement); each
 * tab's `id` is expected to pair with a `role="tabpanel"` sharing the same
 * `pane-tab-${id}` / `pane-tabpanel-${id}` id convention. */
export function PaneTabRail({ tabs, activeTab, onSelect, utility, collapsed }: Props) {
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  function moveSelection(delta: 1 | -1) {
    const currentIndex = tabs.findIndex((t) => t.id === activeTab);
    const nextIndex = (currentIndex + delta + tabs.length) % tabs.length;
    const nextId = tabs[nextIndex].id;
    onSelect(nextId);
    buttonRefs.current[nextId]?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      moveSelection(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      moveSelection(-1);
    }
  }

  return (
    // Roving-tabindex composite widget: focus lives on the active tab
    // (see each tab's tabIndex below), not this tablist container.
    // eslint-disable-next-line jsx-a11y/interactive-supports-focus
    <div
      role="tablist"
      aria-label="Sections"
      onKeyDown={handleKeyDown}
      className={cn(
        "flex shrink-0 items-center gap-1 border-b border-border bg-muted/10 px-2 py-1.5",
        !collapsed && "overflow-x-auto",
      )}
    >
      {tabs.map((tab) => {
        const active = tab.id === activeTab;
        const displayLabel = tab.label ?? tab.id;
        const collapsedLabel = tab.badge ? `${displayLabel}, ${tab.badge} changed` : displayLabel;
        const button = (
          <button
            key={tab.id}
            ref={(el) => {
              buttonRefs.current[tab.id] = el;
            }}
            type="button"
            role="tab"
            id={`pane-tab-${tab.id}`}
            aria-selected={active}
            aria-controls={`pane-tabpanel-${tab.id}`}
            aria-label={collapsed ? collapsedLabel : undefined}
            tabIndex={active ? 0 : -1}
            onClick={() => onSelect(tab.id)}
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
            {!collapsed && <span className="truncate">{displayLabel}</span>}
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

        return collapsed ? (
          <Tooltip key={tab.id}>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent>{collapsedLabel}</TooltipContent>
          </Tooltip>
        ) : (
          button
        );
      })}
      <div className="flex-1" />
      {utility}
    </div>
  );
}
