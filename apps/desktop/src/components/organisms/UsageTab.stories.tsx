import type { Meta, StoryObj } from "@storybook/react-vite";
import { UsageTab } from "./UsageTab";
import { mockTauriInvoke } from "@/lib/storybookTauriMock";

const TODAY = new Date().toISOString().slice(0, 10);

const usageDay = (date: string, input: number, sid: string) => ({
  date,
  model: "claude-sonnet-4-6",
  totals: { inputTokens: input, outputTokens: input / 2, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: [sid],
});

const meta = {
  title: "Organisms/UsageTab",
  component: UsageTab,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="w-96">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof UsageTab>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [
    (Story) => {
      mockTauriInvoke({
        read_ssh_hosts: () => [{ alias: "prod" }],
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
      mockTauriInvoke({
        read_ssh_hosts: () => [],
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

export const SshHostsError: Story = {
  decorators: [
    (Story) => {
      mockTauriInvoke({
        read_ssh_hosts: () => {
          throw new Error("boom");
        },
        read_local_claude_account: () => ({
          status: "ok",
          email: "solo@home.dev",
          organizationName: null,
          displayName: null,
        }),
        read_local_usage: () => ({ days: [usageDay(TODAY, 5000, "a")], files: [] }),
      });
      return <Story />;
    },
  ],
};
