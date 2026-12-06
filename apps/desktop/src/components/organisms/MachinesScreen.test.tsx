import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";

type TestStatus = "blocked" | "working" | "done" | "idle" | "exited";
type TestSession = { sessionId: string; kind: "agent" | "terminal"; status: TestStatus; name?: string };

const mockSshHostsState = vi.hoisted(() => ({
  hosts: [] as Array<{ alias: string; hostname?: string; user?: string; port?: number }>,
}));
vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof mockSshHostsState) => unknown) => sel(mockSshHostsState),
}));

const mockWorkspacesState = vi.hoisted(() => ({
  workspaces: [] as Array<{ id: string; name: string; remoteHost?: string }>,
  layouts: {} as Record<string, { root: unknown; activeSessionId: string }>,
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockWorkspacesState) => unknown) => sel(mockWorkspacesState),
}));

const mockClaudeAccountsState = vi.hoisted(() => ({
  profiles: {} as Record<string, Array<{ id: string; label: string; configDir: string }>>,
}));
vi.mock("@/store/claudeAccounts", () => ({
  useClaudeAccounts: (sel: (s: typeof mockClaudeAccountsState) => unknown) => sel(mockClaudeAccountsState),
}));

import { MachinesScreen } from "./MachinesScreen";

function machineLayout(session: TestSession) {
  return {
    root: { id: `${session.sessionId}-leaf`, type: "leaf", session },
    activeSessionId: session.sessionId,
  };
}

const DEFAULT_PROPS = {
  onClose: vi.fn(),
  onOpenWorkspace: vi.fn(),
  onAddMachine: vi.fn(),
  onNewWorkspace: vi.fn(),
};

beforeEach(() => {
  vi.resetAllMocks();
  mockSshHostsState.hosts = [];
  mockWorkspacesState.workspaces = [];
  mockWorkspacesState.layouts = {};
  mockClaudeAccountsState.profiles = {};
});

describe("MachinesScreen", () => {
  it("renders the local machine with its workspace count and account label", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha" }];
    mockWorkspacesState.layouts = {
      w1: machineLayout({ sessionId: "s1", kind: "agent", status: "working" }),
    };
    mockClaudeAccountsState.profiles = {
      local: [{ id: "p1", label: "Work", configDir: "/home/me/.claude-work" }],
    };

    render(<MachinesScreen {...DEFAULT_PROPS} />);

    const card = screen.getByRole("article", { name: "This machine" });
    expect(within(card).getByText("Alpha")).toBeInTheDocument();
    expect(within(card).getByText("Workspaces").nextElementSibling).toHaveTextContent("1");
    expect(within(card).getByText("Work")).toBeInTheDocument();
    expect(within(card).getByRole("img", { name: "Running" })).toHaveAttribute("data-tone", "pulse");
    expect(screen.getByText("1 machine · 1 workspace · 1 agent")).toBeInTheDocument();
  });

  it("renders every remote host, including one with no workspaces", () => {
    mockSshHostsState.hosts = [
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ];
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Deploy", remoteHost: "prod" }];
    mockWorkspacesState.layouts = {
      w1: machineLayout({ sessionId: "s1", kind: "terminal", status: "idle" }),
    };
    mockClaudeAccountsState.profiles = {
      prod: [{ id: "p1", label: "Prod account", configDir: "/home/me/.claude-prod" }],
    };

    render(<MachinesScreen {...DEFAULT_PROPS} />);

    const prod = screen.getByRole("article", { name: "prod" });
    expect(within(prod).getByText("10.0.0.1")).toBeInTheDocument();
    expect(within(prod).getByText("Deploy")).toBeInTheDocument();
    expect(within(prod).getByText("Prod account")).toBeInTheDocument();
    expect(within(prod).getByText("Workspaces").nextElementSibling).toHaveTextContent("1");

    const lab = screen.getByRole("article", { name: "lab" });
    expect(within(lab).getByText("Workspaces").nextElementSibling).toHaveTextContent("0");
    expect(within(lab).getByText("No Claude accounts")).toBeInTheDocument();
    expect(within(lab).getByText("No workspaces on this machine yet.")).toBeInTheDocument();
  });

  it("uses the running and blocked tones on the machine header", () => {
    mockSshHostsState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
    mockWorkspacesState.workspaces = [
      { id: "w1", name: "Alpha" },
      { id: "w2", name: "Beta", remoteHost: "prod" },
    ];
    mockWorkspacesState.layouts = {
      w1: machineLayout({ sessionId: "s1", kind: "agent", status: "working" }),
      w2: machineLayout({ sessionId: "s2", kind: "agent", status: "blocked" }),
    };

    render(<MachinesScreen {...DEFAULT_PROPS} />);

    expect(
      within(screen.getByRole("article", { name: "This machine" })).getByRole("img", { name: "Running" }),
    ).toHaveAttribute("data-tone", "pulse");
    expect(
      within(screen.getByRole("article", { name: "prod" })).getByRole("img", { name: "Needs input" }),
    ).toHaveAttribute("data-tone", "amber");
  });

  it("calls onOpenWorkspace when a workspace row is clicked", async () => {
    const user = userEvent.setup();
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha" }];
    mockWorkspacesState.layouts = {
      w1: machineLayout({ sessionId: "s1", kind: "agent", status: "idle" }),
    };

    render(<MachinesScreen {...DEFAULT_PROPS} />);

    const card = screen.getByRole("article", { name: "This machine" });
    await user.click(within(card).getByRole("button", { name: /Alpha/ }));
    expect(DEFAULT_PROPS.onOpenWorkspace).toHaveBeenCalledWith("w1");
  });

  it("offers New workspace here on each machine card, scoped to that machine", async () => {
    mockSshHostsState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
    const user = userEvent.setup();
    render(<MachinesScreen {...DEFAULT_PROPS} />);

    const prod = screen.getByRole("article", { name: "prod" });
    await user.click(within(prod).getByRole("button", { name: "New workspace here" }));
    expect(DEFAULT_PROPS.onNewWorkspace).toHaveBeenCalledWith("prod");

    const local = screen.getByRole("article", { name: "This machine" });
    await user.click(within(local).getByRole("button", { name: "New workspace here" }));
    expect(DEFAULT_PROPS.onNewWorkspace).toHaveBeenLastCalledWith(undefined);
  });

  it("calls onAddMachine from the header action", async () => {
    const user = userEvent.setup();
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha" }];
    mockClaudeAccountsState.profiles = {
      local: [{ id: "p1", label: "Work", configDir: "/home/me/.claude-work" }],
    };

    render(<MachinesScreen {...DEFAULT_PROPS} />);

    await user.click(screen.getByRole("button", { name: "Add machine" }));
    expect(DEFAULT_PROPS.onAddMachine).toHaveBeenCalledTimes(1);
  });

  it("shows the empty state when there are no hosts and no local workspaces", async () => {
    const user = userEvent.setup();
    render(<MachinesScreen {...DEFAULT_PROPS} />);

    expect(
      screen.getByText("No machines configured — add one in Settings → Machines."),
    ).toBeInTheDocument();
    expect(screen.getByText("0 machines · 0 workspaces · 0 agents")).toBeInTheDocument();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();

    const addButtons = screen.getAllByRole("button", { name: "Add machine" });
    expect(addButtons).toHaveLength(2);
    await user.click(addButtons[0]);
    expect(DEFAULT_PROPS.onAddMachine).toHaveBeenCalledTimes(1);
  });
});
