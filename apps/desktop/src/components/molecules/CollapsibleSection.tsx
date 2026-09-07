import { useId, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { cn } from "@/lib/utils";

type Props = {
  title: string;
  defaultCollapsed?: boolean;
  /** Shown next to the title while collapsed, so a glance tells you what's hidden without expanding. */
  summary?: string;
  children: React.ReactNode;
  /** Controlled collapse state — when provided (with onCollapsedChange), the
   * caller owns persistence instead of this component's own useState (#483). */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
};

export function CollapsibleSection({
  title,
  defaultCollapsed = false,
  summary,
  children,
  collapsed: collapsedProp,
  onCollapsedChange,
}: Props) {
  const isControlled = collapsedProp !== undefined;
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(defaultCollapsed);
  const collapsed = isControlled ? collapsedProp : uncontrolledCollapsed;
  // Mounting is deferred until the section is first expanded, so a
  // defaultCollapsed section's children don't fetch data no one asked for
  // (e.g. every Git Panel section fetching on every workspace open, since
  // WorkspacePanel keeps all tabs mounted). Once mounted, children stay
  // mounted and are hidden via CSS instead of unmounted on re-collapse, so
  // collapsing never discards in-progress state (e.g. a half-typed form) or
  // forces a re-fetch on every re-expand.
  const [everExpanded, setEverExpanded] = useState(!collapsed);
  // In controlled mode, `collapsed` can flip to false without a click (e.g.
  // restored from persisted state) — `mounted` reacts to that directly
  // instead of relying solely on the toggle-latched `everExpanded`.
  const mounted = everExpanded || !collapsed;
  const panelId = useId();
  const Chevron = collapsed ? ChevronRight : ChevronDown;

  const toggle = () => {
    if (isControlled) {
      onCollapsedChange?.(!collapsed);
    } else {
      setUncontrolledCollapsed((c) => !c);
    }
    setEverExpanded(true);
  };

  return (
    <section className="flex flex-col gap-2">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={!collapsed}
        aria-controls={mounted ? panelId : undefined}
        className="flex w-full items-center gap-1.5 hover:text-foreground"
      >
        <Chevron className="size-3 shrink-0 text-faint-foreground" />
        <Eyebrow as="span" tone="section">{title}</Eyebrow>
        {collapsed && summary && (
          <span className="truncate font-mono text-micro normal-case tracking-normal text-subtle-foreground">
            {summary}
          </span>
        )}
      </button>
      {mounted && (
        <div id={panelId} className={cn("flex flex-col gap-2", collapsed && "hidden")}>
          {children}
        </div>
      )}
    </section>
  );
}
