import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { MachineAccounts } from "./MachineAccounts";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("MachineAccounts", () => {
  it("lists the local machine plus ssh hosts and resolves each", async () => {
    invoke.mockImplementation((cmd: string, args?: { host?: string }) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([{ alias: "prod" }, { alias: "lab" }]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "me@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return args?.host === "prod"
          ? Promise.resolve({ status: "not_installed", email: null, organizationName: null, displayName: null })
          : Promise.reject("ssh: connect timeout");
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);

    expect(await screen.findByText("This machine")).toBeInTheDocument();
    expect(screen.getByText("prod")).toBeInTheDocument();
    expect(screen.getByText("lab")).toBeInTheDocument();

    await waitFor(() => expect(screen.getByText("me@home.dev")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("Claude Code not installed")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("Connection failed")).toBeInTheDocument());
  });

  it("queries local accounts for the local row and remote accounts per ssh host", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([{ alias: "prod" }, { alias: "lab" }]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "me@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return Promise.resolve({ status: "ok", email: "team@home.dev", organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);

    expect(await screen.findByText("prod")).toBeInTheDocument();

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("list_local_accounts"),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("list_remote_accounts", { host: "prod" }),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("list_remote_accounts", { host: "lab" }),
    );
  });

  it("renders only the local machine when there are no ssh hosts", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);
    expect(await screen.findByText("This machine")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Not logged in")).toBeInTheDocument());
  });

  it("shows an error banner and still resolves the local machine when read_ssh_hosts rejects", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.reject(new Error("boom"));
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/failed to load remote machines/i);
    await waitFor(() => expect(screen.getByText("This machine")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("solo@home.dev")).toBeInTheDocument());
  });

  it("retries read_ssh_hosts when the error banner is dismissed", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.reject(new Error("boom"));
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);
    await screen.findByRole("alert");

    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([{ alias: "prod" }]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return Promise.resolve({ status: "ok", email: "team@home.dev", organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss error" }));

    await waitFor(() => expect(screen.getByText("prod")).toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
