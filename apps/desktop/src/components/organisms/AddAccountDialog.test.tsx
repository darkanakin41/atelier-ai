import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/Terminal", () => ({ Terminal: vi.fn(() => <div data-testid="login-terminal" />) }));

const { mockReadLocal, mockReadRemote } = vi.hoisted(() => ({
  mockReadLocal: vi.fn(),
  mockReadRemote: vi.fn(),
}));
vi.mock("@/lib/claudeAccount", () => ({
  readLocalAccount: mockReadLocal,
  readRemoteAccount: mockReadRemote,
}));

const {
  mockCreateLocal,
  mockCreateRemote,
  mockSnapshotLocal,
  mockSnapshotRemote,
} = vi.hoisted(() => ({
  mockCreateLocal: vi.fn(),
  mockCreateRemote: vi.fn(),
  mockSnapshotLocal: vi.fn(),
  mockSnapshotRemote: vi.fn(),
}));
vi.mock("@/lib/claudeAccounts", () => ({
  createLocalAccount: mockCreateLocal,
  createRemoteAccount: mockCreateRemote,
  snapshotLocalAccount: mockSnapshotLocal,
  snapshotRemoteAccount: mockSnapshotRemote,
}));

import { AddAccountDialog } from "./AddAccountDialog";

const NOT_LOGGED_IN = { status: "not_logged_in" as const, email: null, organizationName: null, displayName: null };
const LOGGED_IN = (email: string) => ({ status: "ok" as const, email, organizationName: null, displayName: null });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  mockReadLocal.mockReset().mockResolvedValue(NOT_LOGGED_IN);
  mockReadRemote.mockReset().mockResolvedValue(NOT_LOGGED_IN);
  mockCreateLocal.mockReset().mockResolvedValue(undefined);
  mockCreateRemote.mockReset().mockResolvedValue(undefined);
  mockSnapshotLocal.mockReset().mockResolvedValue({ id: "id-1", label: "Work", email: "w@y.z", organizationName: null, displayName: null, createdAt: "1" });
  mockSnapshotRemote.mockReset().mockResolvedValue({ id: "id-1", label: "Work", email: "w@y.z", organizationName: null, displayName: null, createdAt: "1" });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("AddAccountDialog", () => {
  it("has an accessible label for the account name field", () => {
    render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    expect(screen.getByLabelText("Label")).toBeInTheDocument();
  });

  it("disables continue until a label is entered", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Continue to login" })).toBeDisabled();
    await user.type(screen.getByLabelText("Label"), "Work");
    expect(screen.getByRole("button", { name: "Continue to login" })).toBeEnabled();
  });

  it("creates a local account and shows the login terminal on continue", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    expect(mockCreateLocal).toHaveBeenCalledWith(expect.any(String), "Work");
    expect(await screen.findByTestId("login-terminal")).toBeInTheDocument();
  });

  it("creates a remote account on the given host", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<AddAccountDialog open onOpenChange={vi.fn()} host="prod" onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    expect(mockCreateRemote).toHaveBeenCalledWith("prod", expect.any(String), "Work");
  });

  it("auto-detects a successful login (email change) and snapshots the account", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onAccountAdded = vi.fn();
    const onOpenChange = vi.fn();
    render(<AddAccountDialog open onOpenChange={onOpenChange} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    mockReadLocal.mockResolvedValue(LOGGED_IN("w@y.z"));
    await vi.advanceTimersByTimeAsync(1500);

    await waitFor(() => expect(mockSnapshotLocal).toHaveBeenCalledWith(expect.any(String)));
    expect(onAccountAdded).toHaveBeenCalledWith(expect.objectContaining({ email: "w@y.z" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("supports manually confirming login via the Done button", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onAccountAdded = vi.fn();
    render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    await user.click(screen.getByRole("button", { name: "Done — I've logged in" }));
    await waitFor(() => expect(mockSnapshotLocal).toHaveBeenCalled());
    expect(onAccountAdded).toHaveBeenCalled();
  });

  it("does not re-snapshot when a stray poll tick resolves after a successful finish", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onAccountAdded = vi.fn();
    const onOpenChange = vi.fn();
    render(<AddAccountDialog open onOpenChange={onOpenChange} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    // Make polling reads hang so two interval ticks fire before either resolves,
    // producing an in-flight tick promise that outlives the first finish.
    const resolvers: Array<() => void> = [];
    mockReadLocal.mockImplementation(
      () => new Promise((resolve) => resolvers.push(() => resolve(LOGGED_IN("w@y.z")))),
    );
    await vi.advanceTimersByTimeAsync(3000);
    expect(resolvers.length).toBeGreaterThanOrEqual(2);

    // Resolve every pending read: the first drives finish to success, the rest are stray.
    resolvers.forEach((r) => r());
    await waitFor(() => expect(mockSnapshotLocal).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(3000);

    expect(mockSnapshotLocal).toHaveBeenCalledTimes(1);
    expect(onAccountAdded).toHaveBeenCalledTimes(1);
  });

  it("shows an error and stays on the label step when account creation fails", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockCreateLocal.mockRejectedValue(new Error("create boom"));
    render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));

    expect(await screen.findByText("create boom")).toBeInTheDocument();
    expect(screen.getByLabelText("Label")).toBeInTheDocument();
    expect(screen.queryByTestId("login-terminal")).not.toBeInTheDocument();
  });

  it("shows an error and stays open when the snapshot fails, and allows retry", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onAccountAdded = vi.fn();
    const onOpenChange = vi.fn();
    mockSnapshotLocal.mockRejectedValueOnce(new Error("snapshot boom"));
    render(<AddAccountDialog open onOpenChange={onOpenChange} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    await user.click(screen.getByRole("button", { name: "Done — I've logged in" }));
    expect(await screen.findByText("snapshot boom")).toBeInTheDocument();
    expect(onAccountAdded).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    await user.click(screen.getByRole("button", { name: "Done — I've logged in" }));
    await waitFor(() => expect(mockSnapshotLocal).toHaveBeenCalledTimes(2));
    expect(onAccountAdded).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("resets to the label step when reopened", () => {
    const { rerender } = render(<AddAccountDialog open={false} onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    rerender(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    expect(screen.getByLabelText("Label")).toBeInTheDocument();
  });
});
