import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { NewSessionSplitButton } from "./NewSessionSplitButton";

const meta = {
  title: "Molecules/NewSessionSplitButton",
  component: NewSessionSplitButton,
  tags: ["autodocs"],
  args: { defaultAgentId: "claude", onNewSession: fn() },
} satisfies Meta<typeof NewSessionSplitButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ClaudeDefault: Story = {};
export const OpenCodeDefault: Story = { args: { defaultAgentId: "opencode" } };
export const Large: Story = { args: { size: "lg" } };
