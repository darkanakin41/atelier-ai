import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

type Host = { alias: string; hostname?: string; user?: string; port?: number };

const mockSshHostsState = vi.hoisted(() => ({
  hosts: [] as Host[],
  removeHost: vi.fn(),
  addHost: vi.fn(),
  updateHost: vi.fn(),
  importHosts: vi.fn(),
}));
vi.mock("@/store/sshHosts", () => ({
  useSshHosts: Object.assign((sel: (s: typeof mockSshHostsState) => unknown) => sel(mockSshHostsState), {
    getState: () => mockSshHostsState,
  }),
}));

const mockWorkspacesState = vi.hoisted(() => ({
  workspaces: [] as Array<{ id: string; name: string; folder: string; remoteHost?: string }>,
  layouts: {} as Record<string, { root: unknown; activeSessionId: string }>,
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockWorkspacesState) => unknown) => sel(mockWorkspacesState),
}));

vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: { defaultAgentId: string; update: () => void }) => unknown) =>
    sel({ defaultAgentId: "claude", update: vi.fn() }),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import { MachinesScreen } from "./MachinesScreen";
import { useMachineProfiles } from "@/store/machineProfiles";
import { useMachineSync } from "@/store/machineSync";

const REPORT = {
  os: "Ubuntu 24.04 LTS",
  arch: "x86_64",
  agents: [{ binary: "claude", path: "/home/dev/.local/bin/claude", version: "2.1.40" }],
};

function leaf(sessionId: string, status: string) {
  return { root: { id: `${sessionId}-leaf`, type: "leaf", session: { sessionId, kind: "agent", status } }, activeSessionId: sessionId };
}

const PROPS = { onClose: vi.fn(), onOpenWorkspace: vi.fn(), onNewWorkspace: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  mockSshHostsState.hosts = [];
  mockSshHostsState.removeHost.mockResolvedValue(undefined);
  mockWorkspacesState.workspaces = [];
  mockWorkspacesState.layouts = {};
  invoke.mockImplementation((cmd: string, args: { host?: string | null }) => {
    if (cmd === "detect_machine_agents") return Promise.resolve(REPORT);
    if (cmd === "read_machine_connectors") return Promise.resolve([]);
    if (cmd === "read_remote_claude_account" && args.host === "nas") return Promise.reject("ssh: connect to host nas port 22: Connection timed out");
    return Promise.resolve({ status: "ok", email: null, organizationName: null, displayName: null });
  });
});

describe("MachinesScreen", () => {
  it("lists this machine and each SSH host, and opens on this machine", async () => {
    mockSshHostsState.hosts = [{ alias: "forge", hostname: "forge.lan", user: "dev" }];
    render(<MachinesScreen {...PROPS} />);

    const list = screen.getByRole("listbox", { name: "Machines" });
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual([
      expect.stringContaining("This machine"),
      expect.stringContaining("dev@forge.lan"),
    ]);
    expect(within(list).getByRole("option", { selected: true })).toHaveTextContent("This machine");
    expect(screen.getByRole("heading", { level: 2, name: "This machine" })).toBeInTheDocument();
    expect(await screen.findByText("Ubuntu 24.04 LTS")).toBeInTheDocument();
  });

  it("shows the selected machine's detail and probes it over SSH", async () => {
    mockSshHostsState.hosts = [{ alias: "forge", hostname: "forge.lan" }];
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);

    await user.click(screen.getByRole("option", { name: /forge/ }));

    expect(screen.getByRole("heading", { level: 2, name: "forge" })).toBeInTheDocument();
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("detect_machine_agents", expect.objectContaining({ host: "forge" })),
    );
  });

  it("moves through the list with the arrow keys", async () => {
    mockSshHostsState.hosts = [{ alias: "forge" }, { alias: "atlas" }];
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);

    screen.getByRole("option", { selected: true }).focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("forge");
    await user.keyboard("{End}");
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("atlas");
    expect(screen.getByRole("option", { selected: true })).toHaveFocus();
  });

  it("filters the list and offers to clear a filter with no match", async () => {
    mockSshHostsState.hosts = [{ alias: "forge" }, { alias: "atlas" }];
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);

    await user.type(screen.getByLabelText("Filter machines"), "atl");
    expect(screen.getAllByRole("option")).toHaveLength(1);

    await user.type(screen.getByLabelText("Filter machines"), "xyz");
    expect(screen.getByText("No machine matches “atlxyz”.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("marks an unreachable host and offers Retry connection on it", async () => {
    mockSshHostsState.hosts = [{ alias: "nas" }];
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);

    const row = screen.getByRole("option", { name: /nas/ });
    await within(row).findByText("Unreachable");
    expect(screen.getByText("2 machines · 0 profiles · 0 workspaces · 1 unreachable")).toBeInTheDocument();

    await user.click(row);
    expect(screen.getByRole("alert")).toHaveTextContent("Can't reach nas.");
    invoke.mockClear();
    await user.click(screen.getByRole("button", { name: "Retry connection" }));
    expect(invoke).toHaveBeenCalledWith("read_remote_claude_account", { host: "nas", configDir: null });
  });

  it("shows the empty state when there are no remote machines and opens Add machine from it", async () => {
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);

    expect(screen.getByText("No remote machines yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add machine" }));
    expect(screen.getByRole("dialog", { name: "Add machine" })).toBeInTheDocument();
  });

  it("opens the SSH config import from the empty state", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([{ alias: "lab" }]);
      if (cmd === "read_machine_connectors") return Promise.resolve([]);
      return Promise.resolve(REPORT);
    });
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);

    await user.click(screen.getByRole("button", { name: "Import from ~/.ssh/config" }));
    expect(await screen.findByRole("dialog", { name: "Import from SSH config" })).toBeInTheDocument();
  });

  it("opens Add machine on arrival when asked to", () => {
    mockSshHostsState.hosts = [{ alias: "forge" }];
    render(<MachinesScreen {...PROPS} startAdding />);
    expect(screen.getByRole("dialog", { name: "Add machine" })).toBeInTheDocument();
  });

  it("lists the machine's workspaces and opens one, or a new one on that machine", async () => {
    mockSshHostsState.hosts = [{ alias: "forge" }];
    mockWorkspacesState.workspaces = [{ id: "w1", name: "api", folder: "~/src/api", remoteHost: "forge" }];
    mockWorkspacesState.layouts = { w1: leaf("s1", "blocked") };
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);

    await user.click(screen.getByRole("option", { name: /forge/ }));
    expect(screen.getByRole("option", { name: /forge/ })).toHaveTextContent("1 needs you");
    await user.click(screen.getByRole("button", { name: /api/ }));
    expect(PROPS.onOpenWorkspace).toHaveBeenCalledWith("w1");

    await user.click(screen.getByRole("button", { name: "New workspace here" }));
    expect(PROPS.onNewWorkspace).toHaveBeenCalledWith("forge");
  });

  it("removes a machine after a confirm that names its workspaces", async () => {
    mockSshHostsState.hosts = [{ alias: "forge" }];
    mockWorkspacesState.workspaces = [{ id: "w1", name: "api", folder: "~/src/api", remoteHost: "forge" }];
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);

    await user.click(screen.getByRole("option", { name: /forge/ }));
    await user.click(screen.getByRole("button", { name: "More actions for forge" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove machine" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("1 workspace loses its machine: api.");
    await user.click(within(dialog).getByRole("button", { name: "Remove machine" }));
    await waitFor(() => expect(mockSshHostsState.removeHost).toHaveBeenCalledWith("forge"));
  });

  it("offers no Remove for this machine", async () => {
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "More actions for This machine" }));
    expect(screen.queryByRole("menuitem", { name: "Remove machine" })).not.toBeInTheDocument();
  });
});

describe("MachinesScreen profiles and sync", () => {
  const PINNED = {
    id: "p1",
    name: "Workstation",
    description: "",
    agents: [{ agentId: "claude" as const, rule: { kind: "pinned" as const, version: "2.1.50" } }],
    connectors: [],
  };

  beforeAll(() => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};
  });

  beforeEach(() => {
    useMachineProfiles.setState({ profiles: [PINNED], assignments: {}, autoUpdater: {}, connectors: [] });
    useMachineSync.setState({ runs: {}, driftCounts: {} });
  });

  it("assigns a profile, shows the drift and syncs the machine after review", async () => {
    mockSshHostsState.hosts = [{ alias: "forge", hostname: "forge.lan" }];
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "detect_machine_agents") return Promise.resolve(REPORT);
      if (cmd === "run_agent_sync_step")
        return Promise.resolve({ command: "curl -fsSL https://claude.ai/install.sh | bash -s 2.1.50", exitCode: 0, timedOut: false, output: "" });
      if (cmd === "set_claude_auto_updater") return Promise.resolve(true);
      if (cmd === "read_machine_connectors") return Promise.resolve([{ configDir: "", servers: [], error: null }]);
      return Promise.resolve({ status: "ok", email: null, organizationName: null, displayName: null });
    });
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);
    await user.click(screen.getByRole("option", { name: /forge/ }));

    await user.click(screen.getByRole("combobox", { name: "Profile" }));
    await user.click(screen.getByRole("option", { name: "Workstation" }));
    expect(useMachineProfiles.getState().assignments).toEqual({ forge: "p1" });

    expect(await screen.findByRole("region", { name: /Differences from Workstation/ })).toHaveTextContent("2.1.40 → 2.1.50");
    expect(screen.getByRole("tab", { name: /Agents/ })).toHaveTextContent("2");
    expect(within(screen.getByRole("listbox", { name: "Machines" })).getByRole("option", { name: /forge/ })).toHaveTextContent(
      "2 differ",
    );
    expect(screen.getByText(/1 out of sync/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sync 2 items" }));
    const dialog = screen.getByRole("dialog", { name: "Sync forge to Workstation" });
    expect(dialog).toHaveTextContent("curl -fsSL https://claude.ai/install.sh | bash -s 2.1.50");
    await user.click(within(dialog).getByRole("button", { name: "Sync 2 items" }));

    expect(await screen.findByText(/Sync finished\. forge now matches Workstation/)).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith(
      "run_agent_sync_step",
      expect.objectContaining({ host: "forge", step: { agent: "claude", action: "install", rule: "pinned", version: "2.1.50" } }),
    );
    expect(invoke).toHaveBeenCalledWith("set_claude_auto_updater", { host: "forge", configDir: null, disabled: true });
    expect(useMachineProfiles.getState().autoUpdater).toEqual({ forge: { "": "atelier" } });
  });

  it("shows connector drift on its own tab and installs a missing connector through the connector runner", async () => {
    const playwright = {
      name: "playwright",
      transport: "stdio" as const,
      command: "npx",
      args: ["@playwright/mcp@latest"],
      url: "",
      envVars: [],
      headers: [],
      auth: "none" as const,
    };
    const sentryServer = {
      name: "sentry",
      transport: "http",
      command: null,
      args: [],
      url: "https://mcp.sentry.dev/mcp",
      envKeys: [],
      headerKeys: [],
      signedIn: false,
      hasCredential: false,
    };
    useMachineProfiles.setState({
      profiles: [{ ...PINNED, agents: [], connectors: [{ name: "playwright" }, { name: "sentry" }] }],
      assignments: { forge: "p1" },
      connectors: [playwright, { ...playwright, name: "sentry", transport: "http", command: "", args: [], url: sentryServer.url, auth: "oauth" }],
    });
    mockSshHostsState.hosts = [{ alias: "forge", hostname: "forge.lan" }];
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "detect_machine_agents") return Promise.resolve({ ...REPORT, agents: [{ binary: "claude", path: "/b/claude", version: "2.1.400" }] });
      if (cmd === "read_machine_connectors") return Promise.resolve([{ configDir: "", servers: [sentryServer], error: null }]);
      if (cmd === "run_connector_sync_step")
        return Promise.resolve({ command: "claude 'mcp' 'add-json' 'playwright' '-' '--scope' 'user' < JSON on stdin", exitCode: 0, timedOut: false, output: "" });
      return Promise.resolve({ status: "ok", email: null, organizationName: null, displayName: null });
    });
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);
    await user.click(screen.getByRole("option", { name: /forge/ }));

    const drift = await screen.findByRole("region", { name: /Differences from Workstation/ });
    expect(drift).toHaveTextContent("Missing · stdio · npx @playwright/mcp@latest");
    expect(drift).toHaveTextContent("Registered, not signed in · http OAuth");
    expect(screen.getByRole("tab", { name: /Connectors/ })).toHaveTextContent("2");

    await user.click(screen.getByRole("tab", { name: /Connectors/ }));
    expect(screen.getByRole("row", { name: /sentry/ })).toHaveTextContent("Needs sign-in");
    await user.click(screen.getByRole("button", { name: "Sync playwright" }));
    const dialog = screen.getByRole("dialog", { name: "Sync forge to Workstation" });
    expect(dialog).toHaveTextContent("claude mcp add-json playwright - --scope user");
    await user.click(within(dialog).getByRole("button", { name: "Sync 1 item" }));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        "run_connector_sync_step",
        expect.objectContaining({
          host: "forge",
          step: { connector: playwright, accounts: [{ configDir: "", replace: false }], claudeVersion: "2.1.400" },
        }),
      ),
    );
  });

  it("creates and edits a profile on the Profiles view", async () => {
    useMachineProfiles.setState({ profiles: [] });
    const user = userEvent.setup();
    render(<MachinesScreen {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Profiles" }));
    expect(screen.getByText("No profile yet")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "New profile" })[0]);
    expect(await screen.findByRole("heading", { level: 2, name: "New profile" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /New profile/ })).toHaveAttribute("aria-selected", "true");
  });
});
