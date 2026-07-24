import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockRemoveHost } = vi.hoisted(() => ({ mockRemoveHost: vi.fn() }));
const mockState = vi.hoisted(() => ({
  hosts: [] as { alias: string; hostname?: string; user?: string; port?: number }[],
  removeHost: mockRemoveHost,
}));

vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof mockState) => unknown) => sel(mockState),
}));

vi.mock("./SshHostDialog", () => ({
  SshHostDialog: ({ open, host }: { open: boolean; host?: { alias: string } }) =>
    open ? <div data-testid="ssh-host-dialog">{host ? `edit:${host.alias}` : "add"}</div> : null,
}));

vi.mock("./ImportSshHostsDialog", () => ({
  ImportSshHostsDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="import-dialog" /> : null,
}));

import { SshHostsTab } from "./SshHostsTab";

beforeEach(() => {
  vi.clearAllMocks();
  mockState.hosts = [];
});

describe("SshHostsTab", () => {
  it("shows an empty state when no hosts are registered", () => {
    render(<SshHostsTab />);
    expect(screen.getByText("No remote hosts registered yet.")).toBeInTheDocument();
  });

  it("lists each registered host", () => {
    mockState.hosts = [
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ];
    render(<SshHostsTab />);
    expect(screen.getByText("prod")).toBeInTheDocument();
    expect(screen.getByText("lab")).toBeInTheDocument();
  });

  it("opens the add dialog in add mode", async () => {
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Add host" }));
    expect(screen.getByTestId("ssh-host-dialog")).toHaveTextContent("add");
  });

  it("opens the add dialog in edit mode for a specific host", async () => {
    mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Edit prod" }));
    expect(screen.getByTestId("ssh-host-dialog")).toHaveTextContent("edit:prod");
  });

  it("opens the import dialog", async () => {
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Import from SSH config" }));
    expect(screen.getByTestId("import-dialog")).toBeInTheDocument();
  });

  it("calls removeHost when a host's remove button is clicked", async () => {
    mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Remove prod" }));
    expect(mockRemoveHost).toHaveBeenCalledWith("prod");
  });
});
