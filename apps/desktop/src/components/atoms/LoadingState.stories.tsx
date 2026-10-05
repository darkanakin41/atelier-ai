import type { Meta, StoryObj } from "@storybook/react-vite";
import { LoadingState } from "./LoadingState";

const meta = {
  title: "Atoms/LoadingState",
  component: LoadingState,
  tags: ["autodocs"],
} satisfies Meta<typeof LoadingState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: {} };
export const CustomLabel: Story = { args: { label: "Loading diff…" } };
export const Centered: Story = { args: { className: "justify-center" } };
