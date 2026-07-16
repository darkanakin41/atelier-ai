import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { QueryForm } from "./QueryForm";

const meta = {
  title: "Organisms/QueryForm",
  component: QueryForm,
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
} satisfies Meta<typeof QueryForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const GitLab: Story = {
  args: { provider: "gitlab", value: { projectId: "42" } },
};

export const Jira: Story = {
  args: { provider: "jira", value: { project: "FOO" } },
};
