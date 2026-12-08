import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import userEvent from "@testing-library/user-event";

const { mockReadLocal, mockReadRemote } = vi.hoisted(() => ({
  mockReadLocal: vi.fn(),
  mockReadRemote: vi.fn(),
}));
vi.mock("@/lib/claudeAccount", () => ({
  readAccount: (host: string | undefined, configDir?: string) =>
    host ? mockReadRemote(host, configDir) : mockReadLocal(configDir),
}));

// Stable like the real useHostProfiles' NO_PROFILES — a fresh [] per render
// would re-run the identity fetch forever.
const { mockStore, EMPTY } = vi.hoisted(() => ({
  EMPTY: [] as never[],
  mockStore: {
    byHost: {} as Record<string, { id: string; label: string; configDir: string }[]>,
    addProfile: vi.fn(),
    removeProfile: vi.fn(),
  },
}));
vi.mock("@/store/claudeAccounts", () => ({
  useHostProfiles: (remoteHost?: string) => mockStore.byHost[remoteHost ?? "local"] ?? EMPTY,
  useClaudeAccounts: (sel: (s: typeof mockStore) => unknown) => sel(mockStore),
}));

import { ManagedAccountsSection } from "./ManagedAccountsSection";

const WORK = { id: "p-1", label: "Work", configDir: "C:\\Users\\u\\.claude-work" };
const SOCIOS = { id: "p-2", label: "Socios", configDir: "/home/u/.claude-socios" };
const ok = (email: string) => ({ status: "ok", email, organizationName: null, displayName: null });
const notLoggedIn = { status: "not_logged_in", email: null, organizationName: null, displayName: null };

beforeEach(() => {
  mockStore.byHost = {};
  mockStore.addProfile.mockReset().mockResolvedValue(undefined);
  mockStore.removeProfile.mockReset().mockResolvedValue(undefined);
  mockReadLocal.mockReset().mockResolvedValue(notLoggedIn);
  mockReadRemote.mockReset().mockResolvedValue(notLoggedIn);
});

describe("ManagedAccountsSection", () => {
  it("lists each account with its signed-in email read from its own config folder", async () => {
    mockStore.byHost = { local: [WORK] };
    mockReadLocal.mockResolvedValue(ok("w@y.z"));
    render(<ManagedAccountsSection />);
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.getByText(WORK.configDir)).toBeInTheDocument();
    expect(await screen.findByText("w@y.z")).toBeInTheDocument();
    expect(mockReadLocal).toHaveBeenCalledWith(WORK.configDir);
  });

  it("reads a remote host's accounts over that host", async () => {
    mockStore.byHost = { prod: [SOCIOS] };
    render(<ManagedAccountsSection host="prod" />);
    await waitFor(() => expect(mockReadRemote).toHaveBeenCalledWith("prod", SOCIOS.configDir));
    expect(mockReadLocal).not.toHaveBeenCalled();
  });

  it("marks an account nobody has signed into yet", async () => {
    mockStore.byHost = { local: [WORK] };
    render(<ManagedAccountsSection />);
    expect(await screen.findByText("Not signed in yet")).toBeInTheDocument();
  });

  it("keeps the other rows when one account's identity read fails", async () => {
    const other = { id: "p-3", label: "Other", configDir: "D:\\other" };
    mockStore.byHost = { local: [WORK, other] };
    mockReadLocal.mockImplementation((dir: string) =>
      dir === WORK.configDir ? Promise.reject(new Error("io")) : Promise.resolve(ok("o@y.z")),
    );
    render(<ManagedAccountsSection />);
    expect(await screen.findByText("o@y.z")).toBeInTheDocument();
    expect(screen.getByText("Work")).toBeInTheDocument();
  });

  it("adds an account with a trimmed name and folder", async () => {
    const user = userEvent.setup();
    render(<ManagedAccountsSection host="prod" />);
    await user.type(screen.getByLabelText("Account name"), "  Socios ");
    await user.type(screen.getByLabelText("Account config folder"), " /home/u/.claude-socios ");
    await user.click(screen.getByRole("button", { name: /Add account/ }));
    expect(mockStore.addProfile).toHaveBeenCalledWith("prod", "Socios", "/home/u/.claude-socios");
    await waitFor(() => expect(screen.getByLabelText("Account name")).toHaveValue(""));
  });

  it("refuses a ~ folder on a remote host and says why", async () => {
    const user = userEvent.setup();
    render(<ManagedAccountsSection host="prod" />);
    await user.type(screen.getByLabelText("Account name"), "Socios");
    await user.type(screen.getByLabelText("Account config folder"), "~/.claude-socios");
    await user.click(screen.getByRole("button", { name: /Add account/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(/absolute/);
    expect(mockStore.addProfile).not.toHaveBeenCalled();
  });

  it("requires a name", async () => {
    const user = userEvent.setup();
    render(<ManagedAccountsSection />);
    await user.type(screen.getByLabelText("Account config folder"), "C:\\x");
    await user.click(screen.getByRole("button", { name: /Add account/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("Name the account");
    expect(mockStore.addProfile).not.toHaveBeenCalled();
  });

  it("removes an account only after confirming", async () => {
    mockStore.byHost = { prod: [SOCIOS] };
    const user = userEvent.setup();
    render(<ManagedAccountsSection host="prod" />);
    await user.click(screen.getByRole("button", { name: "Remove account Socios" }));
    expect(mockStore.removeProfile).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    expect(mockStore.removeProfile).toHaveBeenCalledWith("prod", "p-2");
  });
});
