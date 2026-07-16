import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn, userEvent, within } from "storybook/test";
import { AtelierRunPanel } from "./AtelierRunPanel";

const meta = {
  title: "Organisms/AtelierRunPanel",
  component: AtelierRunPanel,
  tags: ["autodocs"],
  args: { folder: "/home/user/atelier-ai", onRun: fn() },
  decorators: [
    (Story) => (
      <div className="w-72">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AtelierRunPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

export const Editing: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: /configure/i }));
  },
};
