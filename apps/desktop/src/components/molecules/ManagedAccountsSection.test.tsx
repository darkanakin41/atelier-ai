import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import userEvent from "@testing-library/user-event";
import type { AccountMeta } from "@/lib/claudeAccounts";
import { hasLiveAgentSessionsOnHost } from "@/lib/accountSwitchWarning";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

const { mockListLocal, mockListRemote, mockDeleteLocal, mockDeleteRemote } = vi.hoisted(() => ({
  mockListLocal: vi.fn(),
  mockListRemote: vi.fn(),
  mockDeleteLocal: vi.fn(),
  mockDeleteRemote: vi.fn(),
}));
vi.mock("@/lib/claudeAccounts", () => ({
  listLocalAccounts: mockListLocal,
  listRemoteAccounts: mockListRemote,
  deleteLocalAccount: mockDeleteLocal,
  deleteRemoteAccount: mockDeleteRemote,
}));

const mockWorkspacesState = vi.hoisted(() => ({
  workspaces: [] as { id: string; remoteHost?: string }[],
  layouts: {} as Record<string, WorkspaceLayout>,
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockWorkspacesState) => unknown) => sel(mockWorkspacesState),
  // Mirrors the real useHasLiveAgentSessionsOnHost (store/workspaces.ts)
  // against this test's own mocked shape, using the real
  // hasLiveAgentSessionsOnHost (lib/accountSwitchWarning.ts isn't mocked in
  // this file) so it can't drift from it.
  useHasLiveAgentSessionsOnHost: (hostKey: string) =>
    hasLiveAgentSessionsOnHost(mockWorkspacesState.workspaces, mockWorkspacesState.layouts, hostKey),
}));

const mockClaudeAccountsState = vi.hoisted(() => ({ hostActiveAccount: {} as Record<string, string> }));
vi.mock("@/store/claudeAccounts", () => ({
  useClaudeAccounts: (sel: (s: typeof mockClaudeAccountsState) => unknown) => sel(mockClaudeAccountsState),
}));

const { mockDialog } = vi.hoisted(() => ({ mockDialog: vi.fn() }));
vi.mock("@/components/organisms/AddAccountDialog", () => ({
  AddAccountDialog: (props: {
    open: boolean;
    onAccountAdded: (a: AccountMeta) => void;
  }) => {
    mockDialog(props);
    return props.open ? (
      <div
        data-testid="add-dialog"
        onClick={() => props.onAccountAdded({ id: "new", label: "New", email: null, organizationName: null, displayName: null, createdAt: "1" })}
      >
        add-dialog
      </div>
    ) : null;
  },
}));

import { ManagedAccountsSection } from "./ManagedAccountsSection";

const account = (over: Partial<AccountMeta>): AccountMeta => ({
  id: "acc-1",
  label: "Work",
  email: null,
  organizationName: null,
  displayName: null,
  createdAt: "2026-01-01T00:00:00Z",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockListLocal.mockResolvedValue([account({ id: "acc-1", label: "Work" })]);
  mockListRemote.mockResolvedValue([account({ id: "acc-2", label: "Prod" })]);
  mockDeleteLocal.mockResolvedValue(undefined);
  mockDeleteRemote.mockResolvedValue(undefined);
  mockWorkspacesState.workspaces = [];
  mockWorkspacesState.layouts = {};
  mockClaudeAccountsState.hostActiveAccount = {};
});

describe("ManagedAccountsSection", () => {
  it("shows a loading indicator while the account list is being fetched", () => {
    let resolveList!: (accounts: AccountMeta[]) => void;
    mockListLocal.mockReturnValue(new Promise((resolve) => (resolveList = resolve)));

    render(<ManagedAccountsSection />);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    resolveList([]);
  });

  it("shows an error message when the account list fails to load", async () => {
    mockListLocal.mockRejectedValue(new Error("network down"));

    render(<ManagedAccountsSection />);

    const errorEl = await screen.findByText("Couldn't load — network down");
    errorEl.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("network down");
  });

  it("retries the failed load when the Retry action is clicked", async () => {
    const user = userEvent.setup();
    mockListLocal.mockRejectedValueOnce(new Error("network down"));

    render(<ManagedAccountsSection />);
    await screen.findByText("Couldn't load — network down");

    mockListLocal.mockResolvedValueOnce([]);
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(mockListLocal).toHaveBeenCalledTimes(2);
  });

  it("renders local accounts once listLocalAccounts resolves", async () => {
    render(<ManagedAccountsSection />);
    expect(await screen.findByText("Work")).toBeInTheDocument();
    expect(mockListLocal).toHaveBeenCalled();
    expect(mockListRemote).not.toHaveBeenCalled();
  });

  it("renders remote accounts via listRemoteAccounts when a host is given", async () => {
    render(<ManagedAccountsSection host="prod" />);
    expect(await screen.findByText("Prod")).toBeInTheDocument();
    expect(mockListRemote).toHaveBeenCalledWith("prod");
    expect(mockListLocal).not.toHaveBeenCalled();
  });

  it("shows a last-used line derived from createdAt", async () => {
    mockListLocal.mockResolvedValue([account({ id: "acc-1", label: "Work", createdAt: new Date().toISOString() })]);
    render(<ManagedAccountsSection />);
    expect(await screen.findByText(/Last used/)).toBeInTheDocument();
  });

  it("shows an ACTIVE badge for the account matching hostActiveAccount", async () => {
    mockClaudeAccountsState.hostActiveAccount = { local: "acc-1" };
    render(<ManagedAccountsSection />);
    await screen.findByText("Work");
    expect(screen.getByText("ACTIVE")).toBeInTheDocument();
  });

  it("does not show an ACTIVE badge when no account matches", async () => {
    mockClaudeAccountsState.hostActiveAccount = { local: "some-other-id" };
    render(<ManagedAccountsSection />);
    await screen.findByText("Work");
    expect(screen.queryByText("ACTIVE")).not.toBeInTheDocument();
  });

  it("shows the shared-identity note when there are multiple saved logins and a live session on the host", async () => {
    mockListLocal.mockResolvedValue([
      account({ id: "acc-1", label: "Work" }),
      account({ id: "acc-2", label: "Personal" }),
    ]);
    mockWorkspacesState.workspaces = [{ id: "ws-1", remoteHost: undefined }];
    mockWorkspacesState.layouts = {
      "ws-1": { root: { id: "r", type: "leaf", session: { sessionId: "s1", kind: "agent", status: "working" } }, activeSessionId: "s1" },
    };
    render(<ManagedAccountsSection />);
    expect(await screen.findByText(/Sessions on this machine share one login/)).toBeInTheDocument();
  });

  it("does not show the shared-identity note with only one saved login", async () => {
    mockWorkspacesState.workspaces = [{ id: "ws-1", remoteHost: undefined }];
    mockWorkspacesState.layouts = {
      "ws-1": { root: { id: "r", type: "leaf", session: { sessionId: "s1", kind: "agent", status: "working" } }, activeSessionId: "s1" },
    };
    render(<ManagedAccountsSection />);
    await screen.findByText("Work");
    expect(screen.queryByText(/Sessions on this machine share one login/)).not.toBeInTheDocument();
  });

  it("does not show the shared-identity note without a live session on the host", async () => {
    mockListLocal.mockResolvedValue([
      account({ id: "acc-1", label: "Work" }),
      account({ id: "acc-2", label: "Personal" }),
    ]);
    render(<ManagedAccountsSection />);
    await screen.findByText("Work");
    expect(screen.queryByText(/Sessions on this machine share one login/)).not.toBeInTheDocument();
  });

  it("asks for confirmation before deleting a local account, then reloads the list", async () => {
    const user = userEvent.setup();
    render(<ManagedAccountsSection />);
    await screen.findByText("Work");

    await user.click(screen.getByRole("button", { name: "Delete account Work" }));
    expect(mockDeleteLocal).not.toHaveBeenCalled();

    await user.click(await screen.findByRole("button", { name: "Delete" }));

    expect(mockDeleteLocal).toHaveBeenCalledWith("acc-1");
    expect(mockDeleteRemote).not.toHaveBeenCalled();
    await waitFor(() => expect(mockListLocal).toHaveBeenCalledTimes(2));
  });

  it("does not delete the account when the confirmation is cancelled", async () => {
    const user = userEvent.setup();
    render(<ManagedAccountsSection />);
    await screen.findByText("Work");

    await user.click(screen.getByRole("button", { name: "Delete account Work" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(mockDeleteLocal).not.toHaveBeenCalled();
    expect(mockListLocal).toHaveBeenCalledTimes(1);
  });

  it("deletes a remote account with the host and reloads the list", async () => {
    const user = userEvent.setup();
    render(<ManagedAccountsSection host="prod" />);
    await screen.findByText("Prod");

    await user.click(screen.getByRole("button", { name: "Delete account Prod" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    expect(mockDeleteRemote).toHaveBeenCalledWith("prod", "acc-2");
    expect(mockDeleteLocal).not.toHaveBeenCalled();
    await waitFor(() => expect(mockListRemote).toHaveBeenCalledTimes(2));
  });

  it("surfaces a delete failure in the row instead of throwing", async () => {
    const user = userEvent.setup();
    mockDeleteLocal.mockRejectedValue(new Error("account is locked"));
    render(<ManagedAccountsSection />);
    await screen.findByText("Work");

    await user.click(screen.getByRole("button", { name: "Delete account Work" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    const errorEl = await screen.findByText("Delete failed.");
    errorEl.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("account is locked");
    expect(mockListLocal).toHaveBeenCalledTimes(1);
  });

  it("clears a previous delete error once a retry succeeds", async () => {
    const user = userEvent.setup();
    mockDeleteLocal.mockRejectedValueOnce(new Error("account is locked"));
    render(<ManagedAccountsSection />);
    await screen.findByText("Work");

    await user.click(screen.getByRole("button", { name: "Delete account Work" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await screen.findByText("Delete failed.");

    await user.click(screen.getByRole("button", { name: "Delete account Work" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByText("Delete failed.")).not.toBeInTheDocument());
    await waitFor(() => expect(mockListLocal).toHaveBeenCalledTimes(2));
  });

  it("opens the AddAccountDialog when 'Add account' is clicked", async () => {
    const user = userEvent.setup();
    render(<ManagedAccountsSection />);
    await screen.findByText("Work");

    expect(screen.queryByTestId("add-dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /add account/i }));
    expect(screen.getByTestId("add-dialog")).toBeInTheDocument();
  });

  it("reloads the account list when the dialog fires onAccountAdded", async () => {
    const user = userEvent.setup();
    render(<ManagedAccountsSection />);
    await screen.findByText("Work");
    await user.click(screen.getByRole("button", { name: /add account/i }));

    await user.click(screen.getByTestId("add-dialog"));

    await waitFor(() => expect(mockListLocal).toHaveBeenCalledTimes(2));
  });
});
