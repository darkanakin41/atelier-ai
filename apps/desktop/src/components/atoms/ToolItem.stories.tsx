import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ToolItem } from "./ToolItem";

const meta = {
  title: "Atoms/ToolItem",
  component: ToolItem,
  tags: ["autodocs"],
  args: { onClick: fn() },
  decorators: [
    (Story) => (
      <ul className="w-48">
        <Story />
      </ul>
    ),
  ],
} satisfies Meta<typeof ToolItem>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { label: "run-tests.sh" } };
export const WithTitle: Story = { args: { label: "deploy.sh", title: "Deploy to production" } };
export const LongLabel: Story = { args: { label: "very-long-script-name-that-truncates.sh" } };
