import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { PreviewPaneBody } from "./PreviewPaneBody";

const meta = {
  title: "Organisms/PreviewPaneBody",
  component: PreviewPaneBody,
  tags: ["autodocs"],
  args: {
    paneId: "pane-1",
    workspaceId: "workspace-1",
    folder: "/home/dev/project",
    url: "http://localhost:5173",
    detectedUrl: null,
    onOpenUrl: fn(),
  },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="h-64 w-full border border-border">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PreviewPaneBody>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const DevServerDetected: Story = {
  args: { url: null, detectedUrl: "http://localhost:3000" },
};

export const NoUrl: Story = {
  args: { url: null, detectedUrl: null },
};
