import { useId, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ariaControlsWhenExpanded } from "@/lib/disclosure";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  title: string;
  defaultCollapsed?: boolean;
  /** Shown next to the title while collapsed, so a glance tells you what's hidden without expanding. */
  summary?: string;
  children: React.ReactNode;
};

export function CollapsibleSection({ title, defaultCollapsed = false, summary, children }: Props) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const panelId = useId();
  const Chevron = collapsed ? ChevronRight : ChevronDown;

  return (
    <section className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
        aria-controls={ariaControlsWhenExpanded(collapsed, panelId)}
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
      {!collapsed && (
        <div id={panelId} className="flex flex-col gap-2">
          {children}
        </div>
      )}
    </section>
  );
}
