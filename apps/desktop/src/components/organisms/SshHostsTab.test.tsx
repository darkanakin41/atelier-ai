import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockRemoveHost, toastSuccess, toastError } = vi.hoisted(() => ({
  mockRemoveHost: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));
const mockState = vi.hoisted(() => ({
  hosts: [] as { alias: string; hostname?: string; user?: string; port?: number }[],
  removeHost: mockRemoveHost,
}));

vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof mockState) => unknown) => sel(mockState),
}));

vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));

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
    expect(
      screen.getByText((_, node) => node?.textContent === "No remote machines yet. Import them from ~/.ssh/config, or add one by hand."),
    ).toBeInTheDocument();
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

  it("clicking Remove opens a confirmation dialog instead of removing immediately", async () => {
    mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Remove prod" }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mockRemoveHost).not.toHaveBeenCalled();
  });

  it("removes the host and toasts success once the dialog is confirmed", async () => {
    mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Remove prod" }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    expect(mockRemoveHost).toHaveBeenCalledWith("prod");
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
  });

  it("cancelling the dialog does not remove the host", async () => {
    mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Remove prod" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(mockRemoveHost).not.toHaveBeenCalled();
  });

  it("toasts an error when removal fails", async () => {
    mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
    mockRemoveHost.mockRejectedValueOnce(new Error("disk full"));
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Remove prod" }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
