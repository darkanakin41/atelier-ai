import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ShortcutsModal } from "./ShortcutsModal";

const meta = {
  title: "Organisms/ShortcutsModal",
  component: ShortcutsModal,
  tags: ["autodocs"],
  args: { open: true, onClose: fn() },
} satisfies Meta<typeof ShortcutsModal>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Closed: Story = {
  args: { open: false },
};
