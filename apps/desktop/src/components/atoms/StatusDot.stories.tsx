import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusDot } from "./StatusDot";

const meta = {
  title: "Atoms/StatusDot",
  component: StatusDot,
  tags: ["autodocs"],
  argTypes: {
    status: { control: "select", options: ["working", "blocked", "done", "idle", "exited"] },
  },
} satisfies Meta<typeof StatusDot>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Working: Story = { args: { status: "working" } };
export const Blocked: Story = { args: { status: "blocked" } };
export const Done: Story = { args: { status: "done" } };
export const Idle: Story = { args: { status: "idle" } };
export const Exited: Story = { args: { status: "exited" } };
