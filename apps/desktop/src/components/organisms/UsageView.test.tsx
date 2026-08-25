import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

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
import { useWorkspaces } from "@/store/workspaces";
import { useSshHosts } from "@/store/sshHosts";

const TODAY = new Date().toISOString().slice(0, 10);

const usageDay = (date: string, model: string, input: number, sid: string) => ({
  date,
  model,
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: [sid],
});

const fileFor = (sessionId: string, date: string, model: string, input: number) => ({
  sessionId,
  days: [usageDay(date, model, input, sessionId)],
});

const UNAVAILABLE = { status: "unavailable", reason: "no token" };

function mockInvoke(overrides: {
  localUsage?: unknown;
  remoteUsage?: unknown;
  localAccounts?: unknown[];
  remoteAccounts?: unknown[];
  localRateLimits?: unknown;
  remoteRateLimits?: unknown;
} = {}) {
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "read_local_claude_account")
      return Promise.resolve({ status: "ok", email: "x@y.z", organizationName: null, displayName: null });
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

beforeEach(() => {
  vi.clearAllMocks();
  useWorkspaces.setState({ workspaces: [], layouts: {} });
  useSshHosts.setState({ hosts: [] });
});

describe("UsageView", () => {
  it("renders one session row per transcript file, Unattributed when unmapped", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] } });
    render(<UsageView />);
    await waitFor(() => expect(screen.getAllByText("Unattributed").length).toBeGreaterThan(0));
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

    render(<UsageView />);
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

    render(<UsageView />);
    await screen.findAllByText("Frontend");
    expect(screen.getAllByText("Unattributed").length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByText("Frontend")[0]);
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(2));

    fireEvent.click(screen.getAllByText("Frontend")[0]);
    await waitFor(() => expect(screen.getAllByRole("row").length).toBeGreaterThan(2));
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

    render(<UsageView />);
    await screen.findAllByText("Zeta");

    const rowOrder = () => screen.getAllByRole("row").slice(1).map((r) => r.textContent ?? "");

    fireEvent.click(screen.getByRole("button", { name: /^Workspace/ }));
    await waitFor(() => expect(rowOrder()[0]).toContain("Alpha"));

    fireEvent.click(screen.getByRole("button", { name: /^Workspace/ }));
    await waitFor(() => expect(rowOrder()[0]).toContain("Zeta"));
  });

  it("shows the empty state when there is no usage in the window", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView />);
    expect(await screen.findByText(/No usage in this window\./i)).toBeInTheDocument();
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
    render(<UsageView />);
    expect(await screen.findByText("42%")).toBeInTheDocument();
  });

  it("shows a dash on the quota tile when no machine has a renderable quota", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView />);
    await screen.findByText(/No usage in this window\./i);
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
    render(<UsageView />);
    expect(await screen.findByText("90%")).toBeInTheDocument();
  });

  it("shows an unreachable-machine message when a machine's usage fetch fails", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "x@y.z", organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.reject(new Error("boom"));
      if (cmd === "list_local_accounts") return Promise.resolve([]);
      if (cmd === "read_local_rate_limits") return Promise.resolve(UNAVAILABLE);
      return Promise.resolve(null);
    });
    render(<UsageView />);
    expect(await screen.findByText(/1 machine unreachable\./i)).toBeInTheDocument();
  });

  it("re-fetches usage when the refresh button is clicked", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageView />);
    await screen.findByText(/No usage in this window\./i);
    const callsBefore = invoke.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh usage" }));
    expect(invoke.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it("switches window without re-fetching", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("old", "2020-01-01", "claude-sonnet-4-6", 99)] } });

    render(<UsageView />);
    await screen.findByText(/No usage in this window\./i);
    const callsBefore = invoke.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(invoke.mock.calls.length).toBe(callsBefore);
    expect(await screen.findByText("2020-01-01")).toBeInTheDocument();
  });
});
