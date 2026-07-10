import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { UsageTab } from "./UsageTab";

const TODAY = new Date().toISOString().slice(0, 10);

const usageDay = (date: string, input: number, sid: string) => ({
  date,
  model: "claude-sonnet-4-6",
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: [sid],
});

beforeEach(() => vi.clearAllMocks());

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
      return Promise.resolve(null);
    });

    render(<UsageTab />);
    await screen.findByText(/No usage in this window\./i);
    const callsBefore = invoke.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(invoke.mock.calls.length).toBe(callsBefore);
  });
});
