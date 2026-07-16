import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { SkillList } from "./SkillList";

const rows = [
  { name: "pdf-tools", description: "Read, write, and manipulate PDF documents.", badge: "update" as const },
  { name: "brainstorming", description: "Explore ideas before implementation.", badge: "installed" as const },
  { name: "deep-research", description: "Fan-out research with cited sources.", badge: "available" as const },
];

const meta = {
  title: "Organisms/SkillList",
  component: SkillList,
  tags: ["autodocs"],
  args: { onSelect: fn(), onRefresh: fn() },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="h-96 w-72 border border-border">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SkillList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { rows, status: "done" },
};

export const Loading: Story = {
  args: { rows: [], status: "loading" },
};

export const Empty: Story = {
  args: { rows: [], status: "done" },
};

export const ErrorState: Story = {
  args: { rows: [], status: "error" },
};
