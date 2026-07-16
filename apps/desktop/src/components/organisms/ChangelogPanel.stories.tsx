import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChangelogPanel } from "./ChangelogPanel";

const meta = {
  title: "Organisms/ChangelogPanel",
  component: ChangelogPanel,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="w-[32rem]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ChangelogPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
