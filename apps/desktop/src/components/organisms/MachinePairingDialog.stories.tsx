import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { MachinePairingDialog } from "./MachinePairingDialog";

const meta = {
  title: "Organisms/MachinePairingDialog",
  component: MachinePairingDialog,
  tags: ["autodocs"],
  args: { open: true, onPair: fn().mockResolvedValue(undefined), onSkip: fn() },
} satisfies Meta<typeof MachinePairingDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const PairingFails: Story = {
  args: { onPair: fn().mockRejectedValue(new Error("network error")) },
};

export const Closed: Story = {
  args: { open: false },
};
