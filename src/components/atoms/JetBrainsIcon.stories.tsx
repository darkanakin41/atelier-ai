import type { Meta, StoryObj } from "@storybook/react-vite";
import { JetBrainsIcon } from "./JetBrainsIcon";

const meta = {
  title: "Atoms/JetBrainsIcon",
  component: JetBrainsIcon,
  tags: ["autodocs"],
} satisfies Meta<typeof JetBrainsIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Small: Story = { args: { className: "size-4" } };
export const Medium: Story = { args: { className: "size-6" } };
export const Large: Story = { args: { className: "size-10" } };
