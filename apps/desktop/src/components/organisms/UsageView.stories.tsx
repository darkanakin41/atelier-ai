import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { UsageView } from "./UsageView";
import { mockTauriInvoke } from "@/lib/storybookTauriMock";
import { useSshHosts } from "@/store/sshHosts";

const TODAY = new Date().toISOString().slice(0, 10);

const usageDay = (date: string, input: number, sid: string) => ({
  date,
  model: "claude-sonnet-4-6",
  totals: { inputTokens: input, outputTokens: input / 2, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: [sid],
});

const meta = {
  title: "Organisms/UsageView",
  component: UsageView,
  tags: ["autodocs"],
  args: { onClose: fn() },
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div className="h-screen w-full">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof UsageView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [
    (Story) => {
      useSshHosts.setState({ hosts: [{ alias: "prod" }] });
      mockTauriInvoke({
        read_local_claude_account: () => ({
          status: "ok",
          email: "me@home.dev",
          organizationName: null,
          displayName: null,
        }),
        read_remote_claude_account: () => ({
          status: "ok",
          email: "me@home.dev",
          organizationName: null,
          displayName: null,
        }),
        read_local_usage: () => ({ days: [usageDay(TODAY, 12000, "a")], files: [] }),
        read_remote_usage: () => ({ days: [usageDay(TODAY, 8000, "b")], files: [] }),
      });
      return <Story />;
    },
  ],
};

export const Empty: Story = {
  decorators: [
    (Story) => {
      useSshHosts.setState({ hosts: [] });
      mockTauriInvoke({
        read_local_claude_account: () => ({
          status: "ok",
          email: "me@home.dev",
          organizationName: null,
          displayName: null,
        }),
        read_local_usage: () => ({ days: [], files: [] }),
      });
      return <Story />;
    },
  ],
};
