// apps/desktop/src/components/organisms/MachineAccounts.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn();
    save = vi.fn();
  },
}));

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { MachineAccounts } from "./MachineAccounts";
import { useSshHosts } from "@/store/sshHosts";

beforeEach(() => {
  vi.clearAllMocks();
  useSshHosts.setState({ hosts: [] });
});

describe("MachineAccounts", () => {
  it("lists the local machine plus registered ssh hosts and resolves each", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod" }, { alias: "lab" }] });
    invoke.mockImplementation((cmd: string, args?: { host?: string }) => {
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

  it("queries local accounts for the local row and remote accounts per registered host", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod" }, { alias: "lab" }] });
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "me@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return Promise.resolve({ status: "ok", email: "team@home.dev", organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);

    expect(await screen.findByText("prod")).toBeInTheDocument();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("list_local_accounts"));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("list_remote_accounts", { host: "prod" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("list_remote_accounts", { host: "lab" }));
  });

  it("renders only the local machine when no hosts are registered", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);
    expect(await screen.findByText("This machine")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Not logged in")).toBeInTheDocument());
    expect(screen.queryByText("prod")).not.toBeInTheDocument();
  });

  it("re-resolves accounts when the refresh button is clicked", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod" }] });
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return Promise.resolve({ status: "ok", email: "team@home.dev", organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);
    await waitFor(() => expect(screen.getByText("solo@home.dev")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Refresh machines" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("read_local_claude_account"));
  });
});
