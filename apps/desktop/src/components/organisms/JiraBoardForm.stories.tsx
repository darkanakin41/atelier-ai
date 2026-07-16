import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { JiraBoardForm } from "./JiraBoardForm";

const meta = {
  title: "Organisms/JiraBoardForm",
  component: JiraBoardForm,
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
} satisfies Meta<typeof JiraBoardForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Guided: Story = {
  args: {
    value: {
      project: "FOO",
      status: "In Progress",
      assignee: "jsmith",
      sprint: "Sprint 3",
      labels: ["bug", "p1"],
    },
  },
};

export const Empty: Story = {
  args: { value: {} },
};

export const JqlMode: Story = {
  args: { value: { jql: 'project = "FOO" AND status = "In Progress"' } },
};
