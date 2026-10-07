import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ResizeHandle } from "./ResizeHandle";

const meta = {
  title: "Atoms/ResizeHandle",
  component: ResizeHandle,
  tags: ["autodocs"],
  args: { label: "Resize panel", onResize: fn() },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="flex h-40 items-stretch gap-2">
        <div className="w-32 rounded-md bg-muted" />
        <Story />
        <div className="flex-1 rounded-md bg-muted" />
      </div>
    ),
  ],
} satisfies Meta<typeof ResizeHandle>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
