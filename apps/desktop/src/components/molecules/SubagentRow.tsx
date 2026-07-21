import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { StatusDot } from "@/components/atoms/StatusDot";
import { subagentDisplayStatus, subagentStatusDot, type SubagentNode } from "@/lib/subagentTree";

type Props = {
  node: SubagentNode;
  parentBlocked: boolean;
};

export function SubagentRow({ node, parentBlocked }: Props) {
  const [expanded, setExpanded] = useState(false);
  const display = subagentDisplayStatus(node, parentBlocked);

  return (
    <li>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        disabled={!node.detail}
        className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left hover:bg-muted/40 disabled:hover:bg-transparent"
      >
        {node.detail ? (
          expanded ? (
            <ChevronDown className="size-2.5 shrink-0 text-muted-foreground/40" />
          ) : (
            <ChevronRight className="size-2.5 shrink-0 text-muted-foreground/40" />
          )
        ) : (
          <span className="size-2.5 shrink-0" />
        )}
        <StatusDot status={subagentStatusDot(display)} />
        <span className="truncate font-mono text-[11px] text-foreground">{node.label}</span>
        <span className="ml-auto shrink-0 font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground/50">
          {display}
        </span>
      </button>
      {expanded && node.detail && (
        <p className="px-2 pb-1.5 pl-7 font-mono text-[9px] text-muted-foreground/50">{node.detail}</p>
      )}
    </li>
  );
}
