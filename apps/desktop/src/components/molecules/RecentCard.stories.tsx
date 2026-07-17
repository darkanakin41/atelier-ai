import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { RecentCard } from "./RecentCard";

const snap = {
  id: "ws-1",
  type: "workbench" as const,
  name: "atelier-ai",
  folder: "~/projects/atelier-ai",
  agentId: "claude" as const,
  remoteHost: undefined,
  createdAt: Date.now() - 86400000,
  lastOpenedAt: Date.now() - 3600000,
};

const meta = {
  title: "Molecules/RecentCard",
  component: RecentCard,
  tags: ["autodocs"],
  args: { onOpen: fn(), onDismiss: fn(), index: 0 },
  parameters: { layout: "padded" },
  decorators: [(Story) => <ul className="w-56"><Story /></ul>],
} satisfies Meta<typeof RecentCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Running: Story = { args: { snapshot: snap, exists: true, running: true } };
export const Idle: Story = { args: { snapshot: snap, exists: true, running: false } };
export const Deleted: Story = { args: { snapshot: snap, exists: false, running: false } };
export const WithRemote: Story = {
  args: { snapshot: { ...snap, remoteHost: "homelab" }, exists: true, running: false },
};
