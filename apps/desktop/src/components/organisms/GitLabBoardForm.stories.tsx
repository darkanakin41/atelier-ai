import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { GitLabBoardForm } from "./GitLabBoardForm";

const meta = {
  title: "Organisms/GitLabBoardForm",
  component: GitLabBoardForm,
  tags: ["autodocs"],
  args: { onChange: fn() },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="w-72">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof GitLabBoardForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { value: {} },
};

export const ProjectScope: Story = {
  args: {
    value: {
      projectId: "42",
      state: "opened",
      labels: ["bug", "p1"],
      milestone: "v1.3.0",
      assignee: "alice",
    },
  },
};

export const GroupScope: Story = {
  args: { value: { groupId: "platform-team", state: "closed" } },
};
