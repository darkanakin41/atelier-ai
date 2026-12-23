import { useRef } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Chip } from "@/components/atoms/Chip";
import { UnknownCountChip } from "@/components/atoms/UnknownCountChip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export type PaneTab = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** `"unknown"` when the count could not be read. */
  badge?: number | "unknown";
};

export const TAB_RAIL_COLLAPSE_WIDTH = 340;

export function shouldCollapseTabRail(panelWidth: number): boolean {
  return panelWidth < TAB_RAIL_COLLAPSE_WIDTH;
}

type Props = {
  tabs: PaneTab[];
  activeTab: string;
  onSelect: (tab: string) => void;
  /** When the panel can't fit full labels — collapse to icon-only tabs
   * (label moves into a tooltip) instead of scrolling them off-screen. */
  collapsed?: boolean;
};

/** Horizontal segmented tab bar across the top of a panel — active tab gets
 * a filled pill background, matching the flat active-row style used
 * elsewhere (Sidebar, WorkspaceRow). Implements the ARIA tabs pattern
 * (role="tablist"/"tab", roving tabindex, Left/Right arrow movement,
 * Home/End to the first/last tab); each
 * tab's `id` is expected to pair with a `role="tabpanel"` sharing the same
 * `pane-tab-${id}` / `pane-tabpanel-${id}` id convention. */
export function PaneTabRail({ tabs, activeTab, onSelect, collapsed }: Props) {
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  function selectIndex(index: number) {
    const nextId = tabs[index].id;
    onSelect(nextId);
    buttonRefs.current[nextId]?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const currentIndex = tabs.findIndex((t) => t.id === activeTab);
    const targets: Record<string, number> = {
      ArrowRight: (currentIndex + 1) % tabs.length,
      ArrowLeft: (currentIndex - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    if (!(e.key in targets)) return;
    e.preventDefault();
    selectIndex(targets[e.key]);
  }

  return (
    // Roving-tabindex composite widget: focus lives on the active tab
    // (see each tab's tabIndex below), not this tablist container.
    // eslint-disable-next-line jsx-a11y/interactive-supports-focus
    <div
      role="tablist"
      aria-label="Sections"
      onKeyDown={handleKeyDown}
      className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border bg-muted/10 px-2 py-1.5"
    >
      {tabs.map((tab) => {
        const active = tab.id === activeTab;
        const Icon = tab.icon;
        const unknown = tab.badge === "unknown";
        const collapsedLabel = unknown
          ? `${tab.label}, couldn't read changes`
          : tab.badge
            ? `${tab.label}, ${tab.badge} changed`
            : tab.label;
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
              "flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs transition-colors",
              active
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-surface-1 hover:text-foreground",
            )}
          >
            <Icon
              aria-hidden="true"
              className="size-3.5 shrink-0"
              style={active ? { color: "var(--primary)" } : undefined}
            />
            {!collapsed && <span className="truncate">{tab.label}</span>}
            {unknown && <UnknownCountChip label="Couldn't read changes" />}
            {!!tab.badge && !unknown && (
              <Chip
                data-testid="pane-tab-badge"
                tone="neutral"
                variant="outline"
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
    </div>
  );
}
