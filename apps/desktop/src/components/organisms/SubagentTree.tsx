import { SubagentRow } from "@/components/molecules/SubagentRow";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import type { SubagentNode } from "@/lib/subagentTree";

type Props = {
  nodes: SubagentNode[];
  parentBlocked: boolean;
};

export function SubagentTree({ nodes, parentBlocked }: Props) {
  if (nodes.length === 0) {
    return (
      <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">
        No subagents in this session yet.
      </p>
    );
  }

  return (
    <ConsoleCard>
      <ul className="flex flex-col">
        {nodes.map((node) => (
          <SubagentRow key={node.label} node={node} parentBlocked={parentBlocked} />
        ))}
      </ul>
    </ConsoleCard>
  );
}
