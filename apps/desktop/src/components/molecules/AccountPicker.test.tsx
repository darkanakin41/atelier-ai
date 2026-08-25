import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const { mockListLocal, mockListRemote } = vi.hoisted(() => ({
  mockListLocal: vi.fn(),
  mockListRemote: vi.fn(),
}));
vi.mock("@/lib/claudeAccounts", () => ({
  listLocalAccounts: mockListLocal,
  listRemoteAccounts: mockListRemote,
}));

const { mockUpdateAccount, mockWorkspacesState } = vi.hoisted(() => ({
  mockUpdateAccount: vi.fn(() => Promise.resolve()),
  mockWorkspacesState: { workspaces: [] as unknown[], layouts: {} as Record<string, unknown> },
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: { updateAccount: typeof mockUpdateAccount }) => unknown) => sel({ updateAccount: mockUpdateAccount }),
    { getState: () => mockWorkspacesState },
  ),
}));

const mockClaudeAccountsState = vi.hoisted(() => ({ hostActiveAccount: {} as Record<string, string> }));
vi.mock("@/store/claudeAccounts", () => ({
  useClaudeAccounts: (sel: (s: typeof mockClaudeAccountsState) => unknown) => sel(mockClaudeAccountsState),
}));

import { AccountPicker } from "./AccountPicker";

const ACCOUNTS = [
  { id: "acc-1", label: "Work", email: "w@y.z", organizationName: null, displayName: null, createdAt: "1" },
  { id: "acc-2", label: "Personal", email: "p@y.z", organizationName: null, displayName: null, createdAt: "2" },
];

beforeEach(() => {
  mockListLocal.mockReset().mockResolvedValue(ACCOUNTS);
  mockListRemote.mockReset().mockResolvedValue(ACCOUNTS);
  mockUpdateAccount.mockReset().mockResolvedValue(undefined);
  mockClaudeAccountsState.hostActiveAccount = {};
  mockWorkspacesState.workspaces = [];
  mockWorkspacesState.layouts = {};
});

describe("AccountPicker", () => {
  it("renders nothing while there are no managed accounts", async () => {
    mockListLocal.mockResolvedValue([]);
    const { container } = render(<AccountPicker workspaceId="ws-1" />);
    await waitFor(() => expect(mockListLocal).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("lists local accounts by default, with the email as a secondary line", async () => {
    const user = userEvent.setup();
    render(<AccountPicker workspaceId="ws-1" />);
    await user.click(await screen.findByRole("combobox"));
    expect(await screen.findByRole("option", { name: "Work w@y.z" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Personal p@y.z" })).toBeInTheDocument();
    expect(mockListLocal).toHaveBeenCalled();
    expect(mockListRemote).not.toHaveBeenCalled();
  });

  it("lists remote accounts for a given host", async () => {
    const user = userEvent.setup();
    render(<AccountPicker workspaceId="ws-1" remoteHost="prod" />);
    await waitFor(() => expect(mockListRemote).toHaveBeenCalledWith("prod"));
    await user.click(await screen.findByRole("combobox"));
    expect(await screen.findByRole("option", { name: "Work w@y.z" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Personal p@y.z" })).toBeInTheDocument();
    expect(mockListLocal).not.toHaveBeenCalled();
  });

  it("distinguishes two accounts with the same label by their email", async () => {
    mockListLocal.mockResolvedValue([
      { id: "acc-1", label: "Work", email: "a@y.z", organizationName: null, displayName: null, createdAt: "1" },
      { id: "acc-2", label: "Work", email: "b@y.z", organizationName: null, displayName: null, createdAt: "2" },
    ]);
    const user = userEvent.setup();
    render(<AccountPicker workspaceId="ws-1" />);
    await user.click(await screen.findByRole("combobox"));
    expect(await screen.findByRole("option", { name: "Work a@y.z" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Work b@y.z" })).toBeInTheDocument();
  });

  it("updates the workspace account directly when no other live session exists", async () => {
    const user = userEvent.setup();
    render(<AccountPicker workspaceId="ws-1" accountId="acc-1" />);
    await user.click(await screen.findByRole("combobox"));
    await user.click(await screen.findByText("Personal"));
    expect(mockUpdateAccount).toHaveBeenCalledWith("ws-1", "acc-2");
  });

  it("clears the account to host default when that option is selected", async () => {
    const user = userEvent.setup();
    render(<AccountPicker workspaceId="ws-1" accountId="acc-1" />);
    await user.click(await screen.findByRole("combobox"));
    await user.click(await screen.findByText("Host default"));
    expect(mockUpdateAccount).toHaveBeenCalledWith("ws-1", undefined);
  });

  it("warns before switching when another live agent session shares the host", async () => {
    const user = userEvent.setup();
    mockClaudeAccountsState.hostActiveAccount = { local: "acc-1" };
    mockWorkspacesState.workspaces = [{ id: "ws-other", remoteHost: undefined }];
    mockWorkspacesState.layouts = {
      "ws-other": { root: { id: "r", type: "leaf", session: { sessionId: "s1", kind: "agent", status: "working" } } },
    };
    render(<AccountPicker workspaceId="ws-1" accountId="acc-1" />);
    await user.click(await screen.findByRole("combobox"));
    await user.click(await screen.findByText("Personal"));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mockUpdateAccount).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Switch anyway" }));
    expect(mockUpdateAccount).toHaveBeenCalledWith("ws-1", "acc-2");
  });

  it("shows 'Host default' as the initial value when no accountId is given", async () => {
    render(<AccountPicker workspaceId="ws-1" />);
    expect(await screen.findByText("Host default")).toBeInTheDocument();
  });

  it("renders nothing (rather than throwing) when the account list fetch rejects", async () => {
    mockListLocal.mockReset().mockRejectedValue(new Error("ssh: connection refused"));
    const { container } = render(<AccountPicker workspaceId="ws-1" />);
    await waitFor(() => expect(mockListLocal).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
