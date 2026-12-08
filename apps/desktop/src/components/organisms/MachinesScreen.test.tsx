import { describe, it, expect, vi, beforeEach } from "vitest";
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

import { MachinesScreen } from "./MachinesScreen";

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
    expect(screen.getByText("2 machines · 0 workspaces · 1 unreachable")).toBeInTheDocument();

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
    invoke.mockImplementation((cmd: string) =>
      cmd === "read_ssh_hosts" ? Promise.resolve([{ alias: "lab" }]) : Promise.resolve(REPORT),
    );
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
