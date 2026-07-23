import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { UsageTab } from "./UsageTab";
import { useWorkspaces } from "@/store/workspaces";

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
  hosts?: unknown[];
  localUsage?: unknown;
  remoteUsage?: unknown;
  localAccounts?: unknown[];
  remoteAccounts?: unknown[];
  localRateLimits?: unknown;
  remoteRateLimits?: unknown;
} = {}) {
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "read_ssh_hosts") return Promise.resolve(overrides.hosts ?? []);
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
});

describe("UsageTab", () => {
  it("renders one session row per transcript file, Unattributed when unmapped", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] } });
    render(<UsageTab />);
    await waitFor(() => expect(screen.getAllByText("Unattributed")).toHaveLength(2));
  });

  it("attributes a mapped session's tokens to its workspace label", async () => {
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Frontend", folder: "/p", agentId: "claude", createdAt: 1, sessionCount: 0 },
      ],
      layouts: {
        "ws-1": {
          activeSessionId: "p1",
          root: { id: "r", type: "leaf", session: { sessionId: "p1", kind: "agent", status: "working", claudeSessionId: "s1" } },
        },
      },
    });
    mockInvoke({ localUsage: { days: [], files: [fileFor("s1", TODAY, "claude-sonnet-4-6", 10)] } });

    render(<UsageTab />);
    expect(await screen.findByText("Frontend")).toBeInTheDocument();
  });

  it("filters rows by the selected workspace", async () => {
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Frontend", folder: "/p", agentId: "claude", createdAt: 1, sessionCount: 0 },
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

    const user = userEvent.setup();
    render(<UsageTab />);
    await screen.findByText("Frontend");
    expect(screen.getAllByText("Unattributed").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("combobox", { name: "Filter by workspace" }));
    await user.click(await screen.findByText("Frontend", { selector: "[role='option'] *" }));

    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(2));
    expect(screen.getAllByText("Frontend").length).toBeGreaterThan(0);
  });

  it("sorts rows by column, toggling ascending then descending on repeat click", async () => {
    useWorkspaces.setState({
      workspaces: [
        { id: "ws-1", type: "workbench", name: "Zeta", folder: "/p", agentId: "claude", createdAt: 1, sessionCount: 0 },
        { id: "ws-2", type: "workbench", name: "Alpha", folder: "/p", agentId: "claude", createdAt: 1, sessionCount: 0 },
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

    render(<UsageTab />);
    await screen.findByText("Zeta");

    const rowOrder = () => screen.getAllByRole("row").slice(1).map((r) => r.textContent ?? "");

    fireEvent.click(screen.getByRole("button", { name: /^Workspace/ }));
    await waitFor(() => expect(rowOrder()[0]).toContain("Alpha"));

    fireEvent.click(screen.getByRole("button", { name: /^Workspace/ }));
    await waitFor(() => expect(rowOrder()[0]).toContain("Zeta"));
  });

  it("shows the empty state when there is no usage in the window", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageTab />);
    expect(await screen.findByText(/No usage in this window\./i)).toBeInTheDocument();
  });

  it("shows an error banner when read_ssh_hosts rejects", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.reject("boom");
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.resolve({ days: [], files: [] });
      if (cmd === "list_local_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<UsageTab />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/failed to load remote machines/i);
  });

  it("shows a rate-limit badge once the quota endpoint resolves", async () => {
    mockInvoke({
      localUsage: { days: [], files: [] },
      localRateLimits: {
        status: "available",
        fiveHour: { percent: 42, resetsAt: null },
        sevenDay: null,
      },
    });
    render(<UsageTab />);
    expect(await screen.findByText(/This machine: 42%/)).toBeInTheDocument();
  });

  it("shows no rate-limit badge when the quota endpoint is unavailable", async () => {
    mockInvoke({ localUsage: { days: [], files: [] } });
    render(<UsageTab />);
    await screen.findByText(/No usage in this window\./i);
    expect(screen.queryByText(/This machine: \d+%/)).not.toBeInTheDocument();
  });

  // The runRateLimit timeout-catch branch shares its timeout mechanism with
  // `run`'s — both go through withTimeout, which has its own direct unit
  // tests (withTimeout.test.ts) proving it rejects when the input never
  // settles. A UsageTab-level test can't distinguish "timeout fired" from
  // "the promise is still pending" here, since both render no badge — so
  // that assertion would pass even with the .catch() handler deleted. The
  // "unavailable" test below already covers the rendering side once the
  // state actually becomes unavailable.

  it("shows independent per-host rate-limit badges, one host's unavailable quota not affecting another's", async () => {
    mockInvoke({
      hosts: [{ alias: "vps", hostname: "vps", user: "u" }],
      localUsage: { days: [], files: [] },
      localRateLimits: {
        status: "available",
        fiveHour: { percent: 10, resetsAt: null },
        sevenDay: null,
      },
      remoteRateLimits: UNAVAILABLE,
    });
    render(<UsageTab />);
    expect(await screen.findByText(/This machine: 10%/)).toBeInTheDocument();
    expect(screen.queryByText(/vps: \d+%/)).not.toBeInTheDocument();
  });

  it("switches window without re-fetching", async () => {
    mockInvoke({ localUsage: { days: [], files: [fileFor("old", "2020-01-01", "claude-sonnet-4-6", 99)] } });

    render(<UsageTab />);
    await screen.findByText(/No usage in this window\./i);
    const callsBefore = invoke.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(invoke.mock.calls.length).toBe(callsBefore);
    expect(await screen.findByText("2020-01-01")).toBeInTheDocument();
  });
});
