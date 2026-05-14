import type { Meta, StoryObj } from "@storybook/react-vite";
import { EmptyState } from "./EmptyState";

const meta = {
  title: "Atoms/EmptyState",
  component: EmptyState,
  tags: ["autodocs"],
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { message: "No items found." } };
export const NoMatches: Story = { args: { message: "No matches." } };
export const NoChanges: Story = { args: { message: "No changes." } };
