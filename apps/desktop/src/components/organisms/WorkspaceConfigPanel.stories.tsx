import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { useWorkspaces } from "@/store/workspaces";
import { makeWorkspace } from "@/lib/storybookFixtures";
import { WorkspaceConfigPanel } from "./WorkspaceConfigPanel";

const meta = {
  title: "Organisms/WorkspaceConfigPanel",
  component: WorkspaceConfigPanel,
  tags: ["autodocs"],
  args: { workspaceId: "ws-1", folder: "/home/user/atelier-ai", onRun: fn() },
  decorators: [
    (Story) => (
      <div className="w-72">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof WorkspaceConfigPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  decorators: [
    (Story) => {
      useWorkspaces.setState({
        workspaces: [makeWorkspace({ id: "ws-1", configMigrated: true })],
      });
      return <Story />;
    },
  ],
};

export const Configured: Story = {
  decorators: [
    (Story) => {
      useWorkspaces.setState({
        workspaces: [
          makeWorkspace({
            id: "ws-1",
            configMigrated: true,
            env: { NODE_ENV: "development", PORT: "3000" },
            setup: "pnpm install",
            run: "pnpm dev",
          }),
        ],
      });
      return <Story />;
    },
  ],
};
