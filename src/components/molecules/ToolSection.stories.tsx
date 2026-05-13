import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ToolSection } from "./ToolSection";
import { ToolItem } from "@/components/atoms/ToolItem";

const meta = {
  title: "Molecules/ToolSection",
  component: ToolSection,
  tags: ["autodocs"],
  args: { onToggle: fn(), collapsed: false, isEmpty: false, emptyLabel: "No items." },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="w-56">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ToolSection>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Loading: Story = {
  args: { label: "Scripts", status: "loading", isEmpty: true, children: null },
};

export const Error: Story = {
  args: { label: "Scripts", status: "error", error: "Permission denied", isEmpty: true, children: null },
};

export const Empty: Story = {
  args: { label: "Scripts", status: "done", isEmpty: true, emptyLabel: "No scripts found.", children: null },
};

export const WithItems: Story = {
  args: {
    label: "Scripts",
    status: "done",
    isEmpty: false,
    children: (
      <>
        <ToolItem label="run-tests.sh" onClick={fn()} />
        <ToolItem label="deploy.sh" onClick={fn()} />
        <ToolItem label="build.sh" onClick={fn()} />
      </>
    ),
  },
};

export const Collapsed: Story = {
  args: {
    label: "Scripts",
    status: "done",
    collapsed: true,
    isEmpty: false,
    children: <ToolItem label="run-tests.sh" onClick={fn()} />,
  },
};
