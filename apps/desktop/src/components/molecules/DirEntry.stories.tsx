import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { DirEntry } from "./DirEntry";

const meta = {
  title: "Molecules/DirEntry",
  component: DirEntry,
  tags: ["autodocs"],
  args: { onNavigate: fn() },
  decorators: [(Story) => <ul className="w-48"><Story /></ul>],
} satisfies Meta<typeof DirEntry>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Directory: Story = { args: { name: "projects" } };
export const ParentDir: Story = { args: { name: ".." } };
export const LongName: Story = { args: { name: "very-long-directory-name-that-truncates" } };
