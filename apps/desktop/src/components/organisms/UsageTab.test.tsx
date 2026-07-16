import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { UsageTab } from "./UsageTab";
import { useWorkspaces } from "@/store/workspaces";

const TODAY = new Date().toISOString().slice(0, 10);

const usageDay = (date: string, input: number, sid: string) => ({
  date,
  model: "claude-sonnet-4-6",
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: [sid],
});

beforeEach(() => {
  vi.clearAllMocks();
  useWorkspaces.setState({ workspaces: [], layouts: {} });
});

describe("UsageTab", () => {
  it("sums two machines sharing one account email (default Today window)", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([{ alias: "prod" }]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "x@y.z", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return Promise.resolve({ status: "ok", email: "x@y.z", organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.resolve({ days: [usageDay(TODAY, 10, "a")] });
      if (cmd === "read_remote_usage") return Promise.resolve({ days: [usageDay(TODAY, 20, "b")] });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<UsageTab />);
    expect(await screen.findByText("x@y.z")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/2 sessions/i)).toBeInTheDocument());
  });

  it("renders the local machine even when read_ssh_hosts rejects", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.reject("boom");
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.resolve({ days: [usageDay(TODAY, 5, "a")] });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<UsageTab />);
    expect(await screen.findByText("solo@home.dev")).toBeInTheDocument();
  });

  it("shows an error banner (not a silent fallback) when read_ssh_hosts rejects", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.reject("boom");
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.resolve({ days: [usageDay(TODAY, 5, "a")] });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<UsageTab />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/failed to load remote machines/i);
  });

  it("retries read_ssh_hosts when the error banner is dismissed", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.reject("boom");
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.resolve({ days: [usageDay(TODAY, 5, "a")] });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<UsageTab />);
    await screen.findByRole("alert");

    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([{ alias: "prod" }]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.resolve({ days: [usageDay(TODAY, 5, "a")] });
      if (cmd === "read_remote_usage") return Promise.resolve({ days: [usageDay(TODAY, 7, "b")] });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss error" }));

    await waitFor(() => expect(screen.getByText(/2 sessions/i)).toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("switches window without re-fetching", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "x@y.z", organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.resolve({ days: [usageDay("2020-01-01", 99, "old")] });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<UsageTab />);
    await screen.findByText(/No usage in this window\./i);
    const callsBefore = invoke.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(invoke.mock.calls.length).toBe(callsBefore);
  });

  describe("By account grouping", () => {
    const account = { id: "acc-1", label: "Work", email: "w@y.z", organizationName: null, displayName: null, createdAt: "1" };

    beforeEach(() => {
      invoke.mockImplementation((cmd: string) => {
        if (cmd === "read_ssh_hosts") return Promise.resolve([]);
        if (cmd === "read_local_claude_account")
          return Promise.resolve({ status: "ok", email: "w@y.z", organizationName: null, displayName: null });
        if (cmd === "read_local_usage") {
          const day = usageDay(TODAY, 10, "s1");
          return Promise.resolve({ days: [day], files: [{ sessionId: "s1", days: [day] }] });
        }
        if (cmd === "list_local_accounts") return Promise.resolve([account]);
        return Promise.resolve(null);
      });
    });

    it("does not show the toggle when no managed accounts exist anywhere", async () => {
      invoke.mockImplementation((cmd: string) => {
        if (cmd === "read_ssh_hosts") return Promise.resolve([]);
        if (cmd === "read_local_claude_account")
          return Promise.resolve({ status: "ok", email: "x@y.z", organizationName: null, displayName: null });
        if (cmd === "read_local_usage") return Promise.resolve({ days: [usageDay(TODAY, 5, "a")] });
        if (cmd === "list_local_accounts") return Promise.resolve([]);
        return Promise.resolve(null);
      });
      render(<UsageTab />);
      await screen.findByText("x@y.z");
      expect(screen.queryByRole("button", { name: "By account" })).not.toBeInTheDocument();
    });

    it("attributes a mapped session's tokens to its account label", async () => {
      useWorkspaces.setState({
        workspaces: [{ id: "ws-1", type: "workbench", name: "W", folder: "/p", agentId: "claude", createdAt: 1, sessionCount: 0 }],
        layouts: {
          "ws-1": {
            activeSessionId: "p1",
            root: { id: "r", type: "leaf", session: { sessionId: "p1", kind: "agent", status: "working", claudeSessionId: "s1", accountId: "acc-1" } },
          },
        },
      });

      render(<UsageTab />);
      await screen.findByText("w@y.z");
      fireEvent.click(screen.getByRole("button", { name: "By account" }));
      expect(await screen.findByText("Work")).toBeInTheDocument();
    });

    it("falls back to Unattributed for a session with no accountId mapping", async () => {
      render(<UsageTab />);
      await screen.findByText("w@y.z");
      fireEvent.click(screen.getByRole("button", { name: "By account" }));
      expect(await screen.findByText("Unattributed")).toBeInTheDocument();
    });

    it("keeps By account across a refresh when the same accounts are still present", async () => {
      render(<UsageTab />);
      await screen.findByText("w@y.z");
      fireEvent.click(screen.getByRole("button", { name: "By account" }));
      const byAccount = await screen.findByRole("button", { name: "By account" });
      expect(byAccount.className).toContain("bg-primary");

      // Same mock (from the describe's beforeEach) — accounts stay present.
      fireEvent.click(screen.getByRole("button", { name: "Refresh usage" }));

      await waitFor(() => expect(screen.getByText("Unattributed")).toBeInTheDocument());
      expect(screen.getByRole("button", { name: "By account" }).className).toContain("bg-primary");
      expect(screen.getByRole("button", { name: "By email" }).className).not.toContain("bg-primary");
    });

    it("falls back to By email when all managed accounts disappear on reload", async () => {
      render(<UsageTab />);
      await screen.findByText("w@y.z");
      fireEvent.click(screen.getByRole("button", { name: "By account" }));
      await screen.findByRole("button", { name: "By email" });

      invoke.mockImplementation((cmd: string) => {
        if (cmd === "read_ssh_hosts") return Promise.resolve([]);
        if (cmd === "read_local_claude_account")
          return Promise.resolve({ status: "ok", email: "w@y.z", organizationName: null, displayName: null });
        if (cmd === "read_local_usage") {
          const day = usageDay(TODAY, 10, "s1");
          return Promise.resolve({ days: [day], files: [{ sessionId: "s1", days: [day] }] });
        }
        if (cmd === "list_local_accounts") return Promise.resolve([]);
        return Promise.resolve(null);
      });

      fireEvent.click(screen.getByRole("button", { name: "Refresh usage" }));

      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "By account" })).not.toBeInTheDocument(),
      );
      expect(await screen.findByText("w@y.z")).toBeInTheDocument();
    });
  });
});
