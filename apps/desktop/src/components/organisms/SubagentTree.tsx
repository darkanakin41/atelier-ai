import { SubagentRow } from "@/components/molecules/SubagentRow";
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
    <ul className="flex flex-col gap-0.5 px-2 pt-2">
      {nodes.map((node) => (
        <SubagentRow key={node.label} node={node} parentBlocked={parentBlocked} />
      ))}
    </ul>
  );
}
