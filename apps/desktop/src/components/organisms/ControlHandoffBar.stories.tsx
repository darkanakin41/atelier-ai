import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ControlHandoffBar } from "./ControlHandoffBar";

const meta = {
  title: "Organisms/ControlHandoffBar",
  component: ControlHandoffBar,
  tags: ["autodocs"],
  args: {
    isController: false,
    canTakeControl: true,
    busy: false,
    onTakeControl: fn(),
    onReleaseControl: fn(),
  },
  decorators: [
    (Story) => (
      <div className="relative h-16 w-96">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ControlHandoffBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Watching: Story = {};

export const InControl: Story = {
  args: { isController: true },
};

export const CannotTakeControl: Story = {
  args: { isController: false, canTakeControl: false },
};

export const Busy: Story = {
  args: { busy: true },
};
