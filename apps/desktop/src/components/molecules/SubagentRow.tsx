import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { StatusDot } from "@/components/atoms/StatusDot";
import { CONSOLE_ROW_DIVIDER } from "@/lib/consoleStyles";
import { subagentDisplayStatus, subagentStatusDot, type SubagentNode } from "@/lib/subagentTree";

type Props = {
  node: SubagentNode;
  parentBlocked: boolean;
};

export function SubagentRow({ node, parentBlocked }: Props) {
  const [expanded, setExpanded] = useState(false);
  const display = subagentDisplayStatus(node, parentBlocked);

  return (
    <li className={CONSOLE_ROW_DIVIDER}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        disabled={!node.detail}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-muted/40 disabled:hover:bg-transparent"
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
        <span className="truncate font-mono text-[11.5px] text-foreground">{node.label}</span>
        <span className="ml-auto shrink-0 rounded-full border border-border/60 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-muted-foreground/60">
          {display}
        </span>
      </button>
      {expanded && node.detail && (
        <p className="px-3 pb-2 pl-8 font-mono text-[10px] text-muted-foreground/50">{node.detail}</p>
      )}
    </li>
  );
}
