import type { Meta, StoryObj } from "@storybook/react-vite";
import type { LeafNode, SplitNode, PaneNode } from "@/lib/workspaceTypes";
import { PaneTreeView } from "./PaneTreeView";

const leaf = (id: string, name: string): LeafNode => ({
  id: `n-${id}`,
  type: "leaf",
  session: { sessionId: id, kind: "agent", status: "working", name },
});

function renderLeaf(l: LeafNode) {
  return (
    <div className="flex h-full w-full items-center justify-center border border-border bg-muted/10 font-mono text-micro text-muted-foreground">
      {l.session.name ?? l.session.sessionId}
    </div>
  );
}

const meta = {
  title: "Organisms/PaneTreeView",
  component: PaneTreeView,
  tags: ["autodocs"],
  args: { renderLeaf, workspaceId: "ws1" },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="flex h-96 w-full">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PaneTreeView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SingleLeaf: Story = {
  args: { node: leaf("a", "agent-1") },
};

const splitTree: SplitNode = {
  id: "s1",
  type: "split",
  direction: "horizontal",
  children: [
    leaf("a", "agent-1"),
    {
      id: "s2",
      type: "split",
      direction: "vertical",
      children: [leaf("b", "terminal"), leaf("c", "file")],
      sizes: [0.5, 0.5],
    },
  ],
  sizes: [0.4, 0.6],
};

export const NestedSplit: Story = {
  args: { node: splitTree as PaneNode },
};

export const FullscreenPane: Story = {
  args: { node: splitTree as PaneNode, fullscreenId: "a" },
};
