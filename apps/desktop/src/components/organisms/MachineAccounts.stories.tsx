import type { Meta, StoryObj } from "@storybook/react-vite";
import { MachineAccounts } from "./MachineAccounts";
import { mockTauriInvoke } from "@/lib/storybookTauriMock";

const meta = {
  title: "Organisms/MachineAccounts",
  component: MachineAccounts,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="w-96">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof MachineAccounts>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [
    (Story) => {
      mockTauriInvoke({
        read_ssh_hosts: () => [{ alias: "prod" }, { alias: "lab" }],
        read_local_claude_account: () => ({
          status: "ok",
          email: "me@home.dev",
          organizationName: null,
          displayName: null,
        }),
        read_remote_claude_account: (args) =>
          args?.host === "prod"
            ? { status: "not_installed", email: null, organizationName: null, displayName: null }
            : { status: "ok", email: "team@home.dev", organizationName: null, displayName: null },
      });
      return <Story />;
    },
  ],
};

export const LocalOnly: Story = {
  decorators: [
    (Story) => {
      mockTauriInvoke({
        read_ssh_hosts: () => [],
        read_local_claude_account: () => ({
          status: "not_logged_in",
          email: null,
          organizationName: null,
          displayName: null,
        }),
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
      });
      return <Story />;
    },
  ],
};
