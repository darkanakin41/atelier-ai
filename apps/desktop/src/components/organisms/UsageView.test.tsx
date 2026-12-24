import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { screen, waitFor, fireEvent, within } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn();
    save = vi.fn();
  },
}));

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { UsageView } from "./UsageView";
import { isoDate } from "@/lib/usage";
import { useWorkspaces } from "@/store/workspaces";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";

const TODAY = isoDate(Date.now());

const usageDay = (date: string, model: string, input: number, sid: string) => ({
  date,
  model,
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: [sid],
});

const fileFor = (sessionId: string, date: string, model: string, input: number) => ({
  sessionId,
  days: [usageDay(date, model, input, sessionId)],
  subagents: [],
});

const UNAVAILABLE = { status: "unavailable", reason: "no token" };

function mockInvoke(overrides: {
  localUsage?: unknown;
  remoteUsage?: unknown;
  localAccounts?: unknown[];
  remoteAccounts?: unknown[];
  localRateLimits?: unknown;
  remoteRateLimits?: unknown;
  localEmail?: string | null;
} = {}) {
  const localEmail = "localEmail" in overrides ? overrides.localEmail : "x@y.z";
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "read_local_claude_account")
      return Promise.resolve({ status: "ok", email: localEmail, organizationName: null, displayName: null });
    if (cmd === "read_remote_claude_account")
      return Promise.resolve({ status: "ok", email: "x@y.z", organizationName: null, displayName: null });
    if (cmd === "read_local_usage") return Promise.resolve(overrides.localUsage ?? { days: [], files: [] });
    if (cmd === "read_remote_usage") return Promise.resolve(overrides.remoteUsage ?? { days: [], files: [] });
    if (cmd === "list_local_accounts") return Promise.resolve(overrides.localAccounts ?? []);
    if (cmd === "list_remote_accounts") return Promise.resolve(overrides.remoteAccounts ?? []);
    if (cmd === "read_local_rate_limits") return Promise.resolve(overrides.localRateLimits ?? UNAVAILABLE);
    if (cmd === "read_remote_rate_limits") return Promise.resolve(overrides.remoteRateLimits ?? UNAVAILABLE);
    return Promise.resolve(null);
  });
}

const onClose = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  useWorkspaces.setState({ workspaces: [], layouts: {} });
  useSshHosts.setState({ hosts: [] });
  useSettings.setState({ billingPlan: "apiCredits", usageBudgetUsd: 0 });
});

describe("UsageView", () => {
  it("renders the page header with its eyebrow, shared title class and meta", () => {
    mockInvoke();
    render(<UsageView onClose={onClose} />);
    const heading = screen.getByRole("heading", { level: 1, name: "Usage" });
    expect(heading).toHaveClass("text-xl", "font-semibold");
    expect(heading.previousElementSibling).toHaveTextContent("Account");
    expect(screen.getByText("Tokens, cost and quota across every machine.")).toBeInTheDocument();
  });

  it("calls onClose when Back is clicked", () => {
    mockInvoke();
    render(<UsageView onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose on Escape", () => {
    mockInvoke();
    render(<UsageView onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows stat and ledger skeletons while the first fetch is pending", () => {
    mockInvoke();
    render(<UsageView onClose={onClose} />);

    expect(screen.getByText("Loading usage…")).toBeInTheDocument();
    expect(screen.getByTestId("usage-stat-skeletons").children).toHaveLength(4);
    const ledgerSkeleton = screen.getByTestId("usage-ledger-skeletons");
    expect(within(ledgerSkeleton).getAllByRole("row", { hidden: true })).toHaveLength(6);
  });

  it("opens the matching workspace from a ledger row's action", async () => {
    const onOpenWorkspace = vi.fn();
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Frontend", folder: "/p", agentId: "claude", projectId: "p1", createdAt: 1, sessionCount: 0 },
      ],
      layouts: {
        "ws-1": {
          activeSessionId: "p1",
          root: { id: "r", type: "leaf", session: { sessionId: "p1", kind: "agent", status: "working", claudeSessionId: "s1" } },
        },
      },
    });
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] } });

    render(<UsageView onClose={onClose} onOpenWorkspace={onOpenWorkspace} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open workspace Frontend" }));

    expect(onOpenWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("notes the active machine scope in a footer", async () => {
    useSshHosts.setState({ hosts: [{ alias: "vps" }] });
    mockInvoke({
      localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] },
      remoteUsage: { days: [], files: [fileFor("s2", TODAY, "claude-sonnet-4-6", 20)] },
    });

    render(<UsageView onClose={onClose} />);
    await screen.findByTestId("usage-ledger");
    fireEvent.click(screen.getByRole("button", { name: "vps" }));

    expect(await screen.findByText("Ledger and totals scoped to vps.")).toBeInTheDocument();
  });

  it("renders one session row per transcript file, Unattributed when unmapped", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] } });
    render(<UsageView onClose={onClose} />);
    await waitFor(() => expect(screen.getAllByText("Unattributed").length).toBeGreaterThan(0));
  });

  it("notes a session's in-range subagents on its row", async () => {
    const file = {
      ...fileFor("s1", TODAY, "claude-sonnet-4-6", 60),
      subagents: [
        [usageDay(TODAY, "claude-sonnet-4-6", 20, "s1")],
        [usageDay(TODAY, "claude-sonnet-4-6", 10, "s1")],
        [usageDay("2020-01-01", "claude-sonnet-4-6", 5, "s1")],
      ],
    };
    mockInvoke({ localUsage: { days: [], files: [file] } });
    render(<UsageView onClose={onClose} />);
    expect(await screen.findByText("incl. 2 subagents · 30")).toBeInTheDocument();
  });

  it("falls through to the machine email, marked (host default), when there is no managed account", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] }, localEmail: "dev@machine.local" });
    render(<UsageView onClose={onClose} />);
    expect(await screen.findByText("dev@machine.local")).toBeInTheDocument();
    expect(screen.getByText("(host default)")).toBeInTheDocument();
  });

  it("resolves to Unknown, not Unattributed, when there is neither a managed account nor a machine email", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] }, localEmail: null });
    render(<UsageView onClose={onClose} />);
    expect(await screen.findByText("Unknown")).toBeInTheDocument();
  });

  it("filters the ledger by machine scope", async () => {
    useSshHosts.setState({ hosts: [{ alias: "vps" }] });
    mockInvoke({
      localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] },
      remoteUsage: { days: [], files: [fileFor("s2", TODAY, "claude-sonnet-4-6", 20)] },
    });
    render(<UsageView onClose={onClose} />);
    const table = await screen.findByTestId("usage-ledger");
    const before = within(table).getAllByRole("row").length;
    fireEvent.click(screen.getByRole("button", { name: "vps" }));
    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(before - 1));
  });

  it("shows the machine each session ran on", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] } });
    render(<UsageView onClose={onClose} />);
    expect(await screen.findAllByText("This machine")).not.toHaveLength(0);
  });

  it("attributes a mapped session's tokens to its workspace label", async () => {
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Frontend", folder: "/p", agentId: "claude", projectId: "p1", createdAt: 1, sessionCount: 0 },
      ],
      layouts: {
        "ws-1": {
          activeSessionId: "p1",
          root: { id: "r", type: "leaf", session: { sessionId: "p1", kind: "agent", status: "working", claudeSessionId: "s1" } },
        },
      },
    });
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] } });

    render(<UsageView onClose={onClose} />);
    expect(await screen.findAllByText("Frontend")).not.toHaveLength(0);
  });

  it("clicking a workspace bar in the rollup filters the ledger, clicking again clears it", async () => {
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Frontend", folder: "/p", agentId: "claude", projectId: "p1", createdAt: 1, sessionCount: 0 },
      ],
      layouts: {
        "ws-1": {
          activeSessionId: "p1",
          root: { id: "r", type: "leaf", session: { sessionId: "p1", kind: "agent", status: "working", claudeSessionId: "s1" } },
        },
      },
    });
    mockInvoke({
      localUsage: {
        days: [],
        files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10), fileFor("s2", TODAY, "claude-sonnet-4-6", 20)],
      },
    });

    render(<UsageView onClose={onClose} />);
    await screen.findAllByText("Frontend");
    expect(screen.getAllByText("Unattributed").length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByText("Frontend")[0]);
    await waitFor(() => expect(within(screen.getByTestId("usage-ledger")).getAllByRole("row")).toHaveLength(3)); // header + 1 data row + totals

    fireEvent.click(screen.getAllByText("Frontend")[0]);
    await waitFor(() => expect(within(screen.getByTestId("usage-ledger")).getAllByRole("row").length).toBeGreaterThan(3));
  });

  it("sorts rows by column, toggling ascending then descending on repeat click", async () => {
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Zeta", folder: "/p", agentId: "claude", projectId: "p1", createdAt: 1, sessionCount: 0 },
        { id: "ws-2", type: "workbench", name: "Alpha", folder: "/p", agentId: "claude", projectId: "p1", createdAt: 1, sessionCount: 0 },
      ],
      layouts: {
        "ws-1": {
          activeSessionId: "p1",
          root: { id: "r1", type: "leaf", session: { sessionId: "p1", kind: "agent", status: "working", claudeSessionId: "s1" } },
        },
        "ws-2": {
          activeSessionId: "p2",
          root: { id: "r2", type: "leaf", session: { sessionId: "p2", kind: "agent", status: "working", claudeSessionId: "s2" } },
        },
      },
    });
    mockInvoke({
      localUsage: {
        days: [],
        files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10), fileFor("s2", TODAY, "claude-sonnet-4-6", 20)],
      },
    });

    render(<UsageView onClose={onClose} />);
    await screen.findAllByText("Zeta");

    const rowOrder = () => within(screen.getByTestId("usage-ledger")).getAllByRole("row").slice(1, -1).map((r) => r.textContent ?? "");

    fireEvent.click(screen.getByRole("button", { name: /^Workspace/ }));
    await waitFor(() => expect(rowOrder()[0]).toContain("Alpha"));

    fireEvent.click(screen.getByRole("button", { name: /^Workspace/ }));
    await waitFor(() => expect(rowOrder()[0]).toContain("Zeta"));
  });

  it("shows a totals row summing tokens, cost, and messages for the rendered rows", async () => {
    mockInvoke({
      localUsage: {
        days: [],
        files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 1_000_000), fileFor("s2", TODAY, "claude-sonnet-4-6", 1_000_000)],
      },
    });
    render(<UsageView onClose={onClose} />);
    await screen.findAllByText("2.0M");
    const table = screen.getByTestId("usage-ledger");
    expect(within(table).getByText("$6.00")).toBeInTheDocument();
  });

  it("shows the empty state naming the selected range", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView onClose={onClose} />);
    expect(await screen.findByText("No sessions ran today.")).toBeInTheDocument();
  });

  it("names the selected range in the empty state after switching windows", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView onClose={onClose} />);
    await screen.findByText("No sessions ran today.");
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "7d" }));
    expect(await screen.findByText(/No sessions ran in the last 7 days\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "7d" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "false");
  });

  it("shows the quota tile once the rate-limit endpoint resolves", async () => {
    mockInvoke({
      localUsage: { days: [], files: [] },
      localRateLimits: {
        status: "available",
        fiveHour: { percent: 42, resetsAt: null },
        sevenDay: null,
      },
    });
    render(<UsageView onClose={onClose} />);
    expect(await screen.findByText("42%")).toBeInTheDocument();
  });

  it("shows a dash on the quota tile when no machine has a renderable quota", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView onClose={onClose} />);
    await screen.findByText("No sessions ran today.");
    expect(screen.getByText("No quota data")).toBeInTheDocument();
  });

  it("shows the most urgent quota across machines", async () => {
    useSshHosts.setState({ hosts: [{ alias: "vps", hostname: "vps", user: "u" }] });
    mockInvoke({
      localUsage: { days: [], files: [] },
      localRateLimits: {
        status: "available",
        fiveHour: { percent: 10, resetsAt: null },
        sevenDay: null,
      },
      remoteRateLimits: {
        status: "available",
        fiveHour: { percent: 90, resetsAt: null },
        sevenDay: null,
      },
    });
    render(<UsageView onClose={onClose} />);
    expect(await screen.findByText("90%")).toBeInTheDocument();
  });

  it("names the unreachable machine and offers a Retry", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "x@y.z", organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.reject(new Error("boom"));
      if (cmd === "list_local_accounts") return Promise.resolve([]);
      if (cmd === "read_local_rate_limits") return Promise.resolve(UNAVAILABLE);
      return Promise.resolve(null);
    });
    render(<UsageView onClose={onClose} />);
    expect(await screen.findByText(/Couldn't reach this machine/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("re-fetches usage when the refresh button is clicked", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView onClose={onClose} />);
    await screen.findByText("No sessions ran today.");
    const callsBefore = invoke.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh usage" }));
    expect(invoke.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it("re-fetches usage when Retry is clicked on the unreachable-machine message", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_usage") return Promise.reject(new Error("boom"));
      return Promise.resolve(UNAVAILABLE);
    });
    render(<UsageView onClose={onClose} />);
    await screen.findByRole("button", { name: "Retry" });
    const callsBefore = invoke.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(invoke.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it("switches window without re-fetching", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("old", "2020-01-01", "claude-sonnet-4-6", 99)] } });

    render(<UsageView onClose={onClose} />);
    await screen.findByText("No sessions ran today.");
    const callsBefore = invoke.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "This month" }));
    expect(invoke.mock.calls.length).toBe(callsBefore);
  });

  it("leads with quota and relabels spend on the subscription plan", async () => {
    useSettings.setState({ billingPlan: "subscription" });
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView onClose={onClose} />);
    await screen.findByText("No sessions ran today.");
    expect(screen.getByText("Equivalent API value")).toBeInTheDocument();
  });

  it("hides the budget meter when no budget is set", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView onClose={onClose} />);
    await screen.findByText("No sessions ran today.");
    expect(screen.queryByText("Monthly budget")).not.toBeInTheDocument();
  });

  it("shows this month's spend against the budget", async () => {
    useSettings.setState({ usageBudgetUsd: 10 });
    mockInvoke({ localUsage: { days: [usageDay(TODAY, "claude-sonnet-4-6", 1_000_000, "s1")], files: [] } });
    render(<UsageView onClose={onClose} />);
    expect(await screen.findByText("$3.00 of $10.00")).toBeInTheDocument();
    expect(screen.getByText("30% used")).toBeInTheDocument();
  });

  it("shows how fresh the usage data is and which machines it covers", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView onClose={onClose} />);
    await screen.findByText("No sessions ran today.");
    expect(screen.getByTestId("usage-freshness")).toHaveTextContent(/Updated .* · this machine/);
  });

  it("marks the tiles partial when a machine fails", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_usage") return Promise.reject(new Error("boom"));
      return Promise.resolve(UNAVAILABLE);
    });
    render(<UsageView onClose={onClose} />);
    expect(await screen.findAllByText("Partial · excludes this machine")).toHaveLength(4);
  });

  it("names the next action when the workspace rollup is empty", async () => {
    const onOpenWorkspace = vi.fn();
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Frontend", folder: "/p", agentId: "claude", projectId: "p1", createdAt: 1, sessionCount: 0 },
      ],
      layouts: {},
    });
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView onClose={onClose} onOpenWorkspace={onOpenWorkspace} />);
    expect(await screen.findByText("No cost recorded in this range")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open a workspace" }));
    expect(onOpenWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("scopes the budget meter's spend to the selected machine", async () => {
    useSshHosts.setState({ hosts: [{ alias: "vps" }] });
    useSettings.setState({ usageBudgetUsd: 12 });
    mockInvoke({
      localUsage: { days: [usageDay(TODAY, "claude-sonnet-4-6", 1_000_000, "s1")], files: [] },
      remoteUsage: { days: [usageDay(TODAY, "claude-sonnet-4-6", 1_000_000, "s2")], files: [] },
    });

    render(<UsageView onClose={onClose} />);
    expect(await screen.findByText("$6.00 of $12.00")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "vps" }));
    expect(await screen.findByText("$3.00 of $12.00")).toBeInTheDocument();
  });
});
