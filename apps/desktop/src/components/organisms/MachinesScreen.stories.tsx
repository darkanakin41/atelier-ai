import type { ReactElement } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { MachinesScreen } from "./MachinesScreen";
import { mockTauriInvoke } from "@/lib/storybookTauriMock";
import type { SshHost } from "@/lib/agents";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import { useSshHosts } from "@/store/sshHosts";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { useSettings } from "@/store/settings";

// Sample data only. The Machines screen as it renders beside a 320px sidebar.

const NOW = Date.now();

const HOSTS: SshHost[] = [
  { alias: "forge", hostname: "forge.lan", user: "dev", port: 22, workspaceRoot: "~/src" },
  { alias: "studio-mac", hostname: "studio.lan", user: "pierre", port: 22, defaultAgentId: "opencode" },
  { alias: "nas-01", hostname: "10.0.0.20", user: "admin", port: 2222 },
];

const WORKSPACES: [string, string | undefined, "working" | "blocked" | null][] = [
  ["atelier-ai", undefined, "working"],
  ["docs-refresh", undefined, null],
  ["cistern", "forge", "working"],
  ["foundry", "forge", "blocked"],
  ["api-gateway", "forge", null],
  ["vigil", "studio-mac", null],
  ["backups", "nas-01", null],
];

function seed(hosts: SshHost[]) {
  const workspaces: Workspace[] = [];
  const layouts: Record<string, WorkspaceLayout> = {};
  WORKSPACES.filter(([, host]) => !host || hosts.some((h) => h.alias === host)).forEach(([id, remoteHost, status], i) => {
    workspaces.push({ id, type: "workbench", name: id, folder: `~/src/${id}`, agentId: "claude", remoteHost, projectId: id, createdAt: NOW - 86_400_000, lastOpenedAt: NOW - i * 60_000, sessionCount: status ? 1 : 0 });
    if (status) layouts[id] = { root: { id, type: "leaf", session: { sessionId: `s-${id}`, kind: "agent", status } }, activeSessionId: `s-${id}` };
  });
  return { workspaces, layouts };
}

function screen(windowWidth: number, hosts: SshHost[] = HOSTS, unreachableHost?: string) {
  return (Story: () => ReactElement) => {
    useSshHosts.setState({ hosts });
    useWorkspaces.setState(seed(hosts));
    useClaudeAccounts.setState({ profiles: {} });
    useSettings.setState({ defaultAgentId: "claude", update: async () => {} });
    mockTauriInvoke({
      read_local_claude_account: () => ({ status: "ok", email: "me@home.dev", organizationName: null, displayName: null }),
      read_remote_claude_account: (args) => {
        if (args?.host === unreachableHost) throw "ssh: connect to host 10.0.0.20 port 2222: Connection timed out";
        return { status: "ok", email: "dev@forge.lan", organizationName: null, displayName: null };
      },
      detect_machine_agents: (args) => {
        if (args?.host && args.host === unreachableHost) throw "ssh: connect to host 10.0.0.20 port 2222: Connection timed out";
        return {
          os: args?.host ? "Ubuntu 24.04.1 LTS" : "Fedora Linux 45",
          arch: "x86_64",
          agents: [
            { binary: "claude", path: "/home/dev/.local/bin/claude", version: "2.1.40" },
            { binary: "opencode", path: "/home/dev/.opencode/bin/opencode", version: "0.15.2" },
            { binary: "codex", path: null, version: null },
            { binary: "pi", path: null, version: null },
          ],
        };
      },
      read_ssh_hosts: () => [{ alias: "lab" }, { alias: "pi-hole" }],
    });
    return (
      <div className="bg-background" style={{ width: windowWidth - 320, height: "100vh" }}>
        <Story />
      </div>
    );
  };
}

const meta = {
  title: "Organisms/MachinesScreen",
  component: MachinesScreen,
  parameters: { layout: "fullscreen" },
  args: { onClose: fn(), onOpenWorkspace: fn(), onNewWorkspace: fn() },
} satisfies Meta<typeof MachinesScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Window1440: Story = {
  decorators: [screen(1440)],
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("option", { name: /forge/ }));
  },
};

export const Window1100: Story = { ...Window1440, decorators: [screen(1100)] };

export const NoRemotes: Story = { decorators: [screen(1440, [])] };

export const Unreachable: Story = {
  decorators: [screen(1440, HOSTS, "nas-01")],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole("option", { name: /nas-01/ });
    await within(row).findByText("Unreachable");
    await userEvent.click(row);
    await expect(canvas.getByRole("alert")).toHaveTextContent("Connection timed out");
  },
};

export const AddingMachine: Story = { args: { startAdding: true }, decorators: [screen(1440)] };
