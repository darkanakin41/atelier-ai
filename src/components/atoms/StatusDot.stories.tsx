import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusDot } from "./StatusDot";

const meta = {
  title: "Atoms/StatusDot",
  component: StatusDot,
  tags: ["autodocs"],
  argTypes: {
    status: { control: "select", options: ["running", "idle", "exited"] },
  },
} satisfies Meta<typeof StatusDot>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Running: Story = { args: { status: "running" } };
export const Idle: Story = { args: { status: "idle" } };
export const Exited: Story = { args: { status: "exited" } };
