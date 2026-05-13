import type { Meta, StoryObj } from "@storybook/react-vite";
import { WorkspaceAvatar } from "./WorkspaceAvatar";

const meta = {
  title: "Atoms/WorkspaceAvatar",
  component: WorkspaceAvatar,
  tags: ["autodocs"],
  argTypes: {
    size: { control: "select", options: ["sm", "md"] },
  },
} satisfies Meta<typeof WorkspaceAvatar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { name: "atelier-ai", size: "sm" } };
export const Running: Story = { args: { name: "atelier-ai", running: true, size: "sm" } };
export const Medium: Story = { args: { name: "atelier-ai", size: "md" } };
export const MediumRunning: Story = { args: { name: "atelier-ai", running: true, size: "md" } };
export const LongName: Story = { args: { name: "my-project-workspace", size: "sm" } };
