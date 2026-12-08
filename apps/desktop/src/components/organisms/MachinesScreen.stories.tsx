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
import { useMachineProfiles } from "@/store/machineProfiles";
import { useMachineSync, type SyncRun } from "@/store/machineSync";
import type { MachineProfile } from "@/lib/machineProfiles";
import type { SyncStep } from "@/lib/profileDrift";
import { emptyConnector, secretNames, type ConnectorDefinition, type InstalledConnector } from "@/lib/connectors";
import { omitKey } from "@/lib/omitKey";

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

const PROFILES: MachineProfile[] = [
  {
    id: "workstation",
    name: "Workstation",
    description: "Daily driver: interactive Claude Code and OpenCode.",
    agents: [
      { agentId: "claude", rule: { kind: "pinned", version: "2.1.40" } },
      { agentId: "opencode", rule: { kind: "latest" } },
    ],

    connectors: [{ name: "playwright" }, { name: "github" }, { name: "sentry" }],
  },
  {
    id: "runner",
    name: "Headless runner",
    description: "CI boxes that only run Claude Code.",
    agents: [{ agentId: "claude", rule: { kind: "stable" } }],
    connectors: [],
  },
];

const CATALOG: ConnectorDefinition[] = [
  { ...emptyConnector(), name: "playwright", command: "npx", args: ["@playwright/mcp@latest"] },
  {
    ...emptyConnector(),
    name: "github",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
    envVars: ["GITHUB_TOKEN"],
    auth: "secret",
  },
  { ...emptyConnector(), name: "sentry", transport: "http", url: "https://mcp.sentry.dev/mcp", auth: "oauth" },
];

function server(def: ConnectorDefinition, signedIn: boolean | null = null): InstalledConnector {
  return {
    name: def.name,
    transport: def.transport,
    command: def.command || null,
    args: def.args,
    url: def.url || null,
    envKeys: def.envVars,
    headerKeys: def.headers,
    signedIn,
    hasCredential: false,
  };
}

// forge: github has an old argument list, sentry waits for /mcp, playwright
// is missing and a hand-installed context7 is not in the profile.
const FORGE_CONNECTORS: InstalledConnector[] = [
  { ...server(CATALOG[1]), args: ["@modelcontextprotocol/server-github"] },
  server(CATALOG[2], false),
  { ...server({ ...emptyConnector(), name: "context7", transport: "http", url: "https://mcp.context7.com/mcp" }) },
];

const FORGE_AGENTS = [
  { binary: "claude", path: "/home/dev/.local/bin/claude", version: "2.1.31" },
  { binary: "opencode", path: null, version: null },
  { binary: "codex", path: "/home/dev/.local/bin/codex", version: "0.46.0" },
  { binary: "pi", path: null, version: null },
];

const UPDATE_CLAUDE: SyncStep = {
  id: "agent:claude",
  kind: "agent",
  agentId: "claude",
  action: "install",
  rule: { kind: "pinned", version: "2.1.40" },
  title: "Update Claude Code 2.1.31 → 2.1.40",
  command: "curl -fsSL https://claude.ai/install.sh | bash -s 2.1.40",
};
const INSTALL_OPENCODE: SyncStep = {
  id: "agent:opencode",
  kind: "agent",
  agentId: "opencode",
  action: "install",
  rule: { kind: "latest" },
  title: "Install OpenCode (Latest)",
  command: "curl -fsSL https://opencode.ai/v2/install | bash -s -- --no-modify-path",
};
const AUTO_OFF: SyncStep = {
  id: "auto-updater",
  kind: "auto-updater",
  disable: true,
  configDirs: [""],
  title: "Turn off Claude Code auto-update",
  command: "Set env.DISABLE_AUTOUPDATER=1 in settings.json of 1 account",
};

const RUNNING: SyncRun = {
  profileName: "Workstation",
  startedAt: NOW - 34_000,
  steps: [
    { step: UPDATE_CLAUDE, status: "running", lastLine: "Downloading Claude Code 2.1.40 for linux-x64..." },
    { step: INSTALL_OPENCODE, status: "queued" },
    { step: AUTO_OFF, status: "queued" },
  ],
};

const FAILED: SyncRun = {
  profileName: "Workstation",
  startedAt: NOW - 90_000,
  finishedAt: NOW - 20_000,
  steps: [
    { step: UPDATE_CLAUDE, status: "done", lastLine: "Claude Code 2.1.40 installed" },
    {
      step: INSTALL_OPENCODE,
      status: "failed",
      error: "Exited with status 127",
      command: INSTALL_OPENCODE.command,
      output: "bash: line 1: curl: command not found",
    },
    { step: AUTO_OFF, status: "done" },
  ],
};

type Extras = { profiles?: boolean; run?: SyncRun };

function screen(windowWidth: number, hosts: SshHost[] = HOSTS, unreachableHost?: string, extras: Extras = {}) {
  return (Story: () => ReactElement) => {
    useSshHosts.setState({ hosts });
    useWorkspaces.setState(seed(hosts));
    useClaudeAccounts.setState({ profiles: {} });
    useMachineProfiles.setState(
      extras.profiles
        ? {
            profiles: PROFILES,
            connectors: CATALOG,
            saveConnector: async (connector) => {
              useMachineProfiles.setState((s) => ({
                connectors: [...s.connectors.filter((c) => c.name !== connector.name), connector],
              }));
            },
            assignments: { local: "workstation", forge: "workstation", "studio-mac": "runner" },
            autoUpdater: { local: { "": "atelier" } },
            saveProfile: async (profile) => {
              useMachineProfiles.setState((s) => ({ profiles: s.profiles.map((p) => (p.id === profile.id ? profile : p)) }));
            },
            assign: async (hostKey, profileId) => {
              useMachineProfiles.setState((s) => ({
                assignments: profileId ? { ...s.assignments, [hostKey]: profileId } : omitKey(s.assignments, hostKey),
              }));
            },
          }
        : { profiles: [], assignments: {}, autoUpdater: {}, connectors: [] },
    );
    useMachineSync.setState({
      runs: extras.run ? { forge: extras.run } : {},
      driftCounts: {},
      start: async () => {},
      retryFailed: async () => {},
    });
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
          agents:
            args?.host === "forge"
              ? FORGE_AGENTS
              : [
                  { binary: "claude", path: "/home/dev/.local/bin/claude", version: "2.1.40" },
                  { binary: "opencode", path: "/home/dev/.opencode/bin/opencode", version: "0.15.2" },
                  { binary: "codex", path: null, version: null },
                  { binary: "pi", path: null, version: null },
                ],
        };
      },
      read_ssh_hosts: () => [{ alias: "lab" }, { alias: "pi-hole" }],
      read_machine_connectors: (args) => {
        if (args?.host && args.host === unreachableHost) throw "ssh: connect to host 10.0.0.20 port 2222: Connection timed out";
        const servers = args?.host === "forge" ? FORGE_CONNECTORS : CATALOG.map((c) => server(c, c.auth === "oauth" ? true : null));
        return [{ configDir: "", servers, error: null }];
      },
      connector_secrets_status: (args) => secretNames(args?.connector as ConnectorDefinition).map(() => "stored"),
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

const selectForge = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  await userEvent.click(within(canvasElement).getByRole("option", { name: /forge/ }));
};

export const DriftFromProfile: Story = {
  decorators: [screen(1440, HOSTS, undefined, { profiles: true })],
  play: async (context) => {
    await selectForge(context);
    const canvas = within(context.canvasElement);
    await canvas.findByRole("region", { name: /Differences from Workstation/ });
    await expect(canvas.getByRole("button", { name: "Sync 4 items" })).toBeEnabled();
  },
};

export const DriftFromProfile1100: Story = {
  ...DriftFromProfile,
  decorators: [screen(1100, HOSTS, undefined, { profiles: true })],
};

export const SyncReview: Story = {
  decorators: [screen(1440, HOSTS, undefined, { profiles: true })],
  play: async (context) => {
    await selectForge(context);
    const canvas = within(context.canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Sync 4 items" }));
    const dialog = within(document.body).getByRole("dialog", { name: "Sync forge to Workstation" });
    await expect(dialog).toHaveTextContent("curl -fsSL https://claude.ai/install.sh | bash -s 2.1.40");
  },
};

export const SyncInProgress: Story = {
  decorators: [screen(1440, HOSTS, undefined, { profiles: true, run: RUNNING })],
  play: selectForge,
};

export const SyncFailed: Story = {
  decorators: [screen(1440, HOSTS, undefined, { profiles: true, run: FAILED })],
  play: async (context) => {
    await selectForge(context);
    await expect(within(context.canvasElement).getByRole("alert")).toHaveTextContent("Sync finished with 1 failure");
  },
};

export const ProfileEditorWithChange: Story = {
  decorators: [screen(1440, HOSTS, undefined, { profiles: true })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Profiles" }));
    await userEvent.click(canvas.getByRole("button", { name: "Add agent" }));
    await userEvent.click(within(document.body).getByRole("menuitem", { name: "Codex" }));
    await expect(canvas.getByText(/1 unsaved change/)).toBeInTheDocument();
  },
};

export const ConnectorsTabWithDrift: Story = {
  decorators: [screen(1440, HOSTS, undefined, { profiles: true })],
  play: async (context) => {
    await selectForge(context);
    const canvas = within(context.canvasElement);
    await userEvent.click(await canvas.findByRole("tab", { name: /Connectors/ }));
    await expect(await canvas.findByRole("row", { name: /sentry/ })).toHaveTextContent("Needs sign-in");
    await expect(canvas.getByRole("row", { name: /context7/ })).toHaveTextContent(/not in profile/i);
  },
};

export const ProfileEditorConnectors: Story = {
  decorators: [screen(1440, HOSTS, undefined, { profiles: true })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Profiles" }));
    await expect(canvas.getByRole("row", { name: /github/ })).toHaveTextContent("GITHUB_TOKEN · keychain");
  },
};

export const ConnectorDialogEdit: Story = {
  decorators: [screen(1440, HOSTS, undefined, { profiles: true })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Profiles" }));
    await userEvent.click(canvas.getByRole("button", { name: "Edit github" }));
    const dialog = within(document.body).getByRole("dialog", { name: "Edit github" });
    await expect(await within(dialog).findByPlaceholderText("Stored in the keychain")).toHaveValue("");
  },
};

export const SyncReviewWithOAuth: Story = {
  decorators: [screen(1440, HOSTS, undefined, { profiles: true })],
  play: async (context) => {
    await selectForge(context);
    const canvas = within(context.canvasElement);
    await canvas.findByRole("region", { name: /Differences from Workstation/ });
    const sync = await canvas.findByRole("button", { name: /^Sync \d+ items$/ });
    await userEvent.click(sync);
    const dialog = within(document.body).getByRole("dialog", { name: "Sync forge to Workstation" });
    await expect(within(dialog).getByRole("checkbox", { name: "sentry needs sign-in" })).toBeDisabled();
  },
};
