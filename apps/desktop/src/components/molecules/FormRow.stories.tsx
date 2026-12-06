import type { Meta, StoryObj } from "@storybook/react-vite";
import { FormRow } from "./FormRow";

const meta = {
  title: "Molecules/FormRow",
  component: FormRow,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="w-64">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof FormRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithText: Story = {
  args: {
    label: "Folder",
    htmlFor: "story-folder",
    children: <span className="font-mono text-xs text-muted-foreground">~/projects/my-app</span>,
  },
};
