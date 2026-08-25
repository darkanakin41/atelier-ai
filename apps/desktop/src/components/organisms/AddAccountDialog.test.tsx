import { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/Terminal", () => ({ Terminal: vi.fn(() => <div data-testid="login-terminal" />) }));

const { mockToastError } = vi.hoisted(() => ({ mockToastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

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
  mockDeleteLocal,
  mockDeleteRemote,
  mockListLocal,
  mockListRemote,
} = vi.hoisted(() => ({
  mockCreateLocal: vi.fn(),
  mockCreateRemote: vi.fn(),
  mockSnapshotLocal: vi.fn(),
  mockSnapshotRemote: vi.fn(),
  mockDeleteLocal: vi.fn(),
  mockDeleteRemote: vi.fn(),
  mockListLocal: vi.fn(),
  mockListRemote: vi.fn(),
}));
vi.mock("@/lib/claudeAccounts", () => ({
  createLocalAccount: mockCreateLocal,
  createRemoteAccount: mockCreateRemote,
  snapshotLocalAccount: mockSnapshotLocal,
  snapshotRemoteAccount: mockSnapshotRemote,
  deleteLocalAccount: mockDeleteLocal,
  deleteRemoteAccount: mockDeleteRemote,
  listLocalAccounts: mockListLocal,
  listRemoteAccounts: mockListRemote,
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
  mockDeleteLocal.mockReset().mockResolvedValue(undefined);
  mockDeleteRemote.mockReset().mockResolvedValue(undefined);
  mockListLocal.mockReset().mockResolvedValue([]);
  mockListRemote.mockReset().mockResolvedValue([]);
  mockToastError.mockReset();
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

  it("caps the label at 40 characters", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "x".repeat(60));
    expect(screen.getByLabelText("Label")).toHaveValue("x".repeat(40));
  });

  it("rejects a duplicate label and keeps continue disabled", async () => {
    mockListLocal.mockResolvedValue([
      { id: "id-1", label: "Work", email: "w@y.z", organizationName: null, displayName: null, createdAt: "1" },
    ]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");

    expect(await screen.findByText('An account named "Work" already exists.')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue to login" })).toBeDisabled();
    expect(mockCreateLocal).not.toHaveBeenCalled();
  });

  it("treats duplicate label matching case-insensitively", async () => {
    mockListLocal.mockResolvedValue([
      { id: "id-1", label: "Work", email: "w@y.z", organizationName: null, displayName: null, createdAt: "1" },
    ]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "work");

    expect(await screen.findByText('An account named "work" already exists.')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue to login" })).toBeDisabled();
  });

  it("checks the given host's accounts (not the local ones) for duplicates", async () => {
    mockListLocal.mockResolvedValue([
      { id: "id-1", label: "Work", email: "w@y.z", organizationName: null, displayName: null, createdAt: "1" },
    ]);
    mockListRemote.mockResolvedValue([]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<AddAccountDialog open host="prod" onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");

    expect(screen.queryByText('An account named "Work" already exists.')).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue to login" })).toBeEnabled();
    expect(mockListRemote).toHaveBeenCalledWith("prod");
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

    await user.click(screen.getByRole("button", { name: "I've finished logging in" }));
    await waitFor(() => expect(mockSnapshotLocal).toHaveBeenCalled());
    expect(onAccountAdded).toHaveBeenCalled();
  });

  it("does not re-snapshot when a stray poll tick resolves after a successful finish (dialog still open)", async () => {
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
    expect(mockDeleteLocal).toHaveBeenCalledWith(expect.any(String));
  });

  it("does not toast when the create-failure cleanup itself fails (the create error is already shown)", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockCreateLocal.mockRejectedValue(new Error("create boom"));
    mockDeleteLocal.mockRejectedValue(new Error("cleanup also boom"));
    render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));

    expect(await screen.findByText("create boom")).toBeInTheDocument();
    await waitFor(() => expect(mockDeleteLocal).toHaveBeenCalled());
    expect(mockToastError).not.toHaveBeenCalled();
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

    await user.click(screen.getByRole("button", { name: "I've finished logging in" }));
    expect(await screen.findByText("snapshot boom")).toBeInTheDocument();
    expect(onAccountAdded).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    await user.click(screen.getByRole("button", { name: "I've finished logging in" }));
    await waitFor(() => expect(mockSnapshotLocal).toHaveBeenCalledTimes(2));
    expect(onAccountAdded).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("resets to the label step when reopened", () => {
    const { rerender } = render(<AddAccountDialog open={false} onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    rerender(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    expect(screen.getByLabelText("Label")).toBeInTheDocument();
  });

  it("deletes the provisional local account when closed mid-login", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { rerender } = render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    rerender(<AddAccountDialog open={false} onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);

    expect(mockDeleteLocal).toHaveBeenCalledWith(mockCreateLocal.mock.calls[0][0]);
  });

  it("deletes the provisional remote account when closed mid-login", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { rerender } = render(<AddAccountDialog open host="prod" onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    rerender(<AddAccountDialog open={false} host="prod" onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);

    expect(mockDeleteRemote).toHaveBeenCalledWith("prod", mockCreateRemote.mock.calls[0][1]);
  });

  it("does not delete the account when closed after the label step (nothing created yet)", () => {
    const { rerender } = render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    rerender(<AddAccountDialog open={false} onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);

    expect(mockDeleteLocal).not.toHaveBeenCalled();
    expect(mockDeleteRemote).not.toHaveBeenCalled();
  });

  it("does not delete the account when closed after a successful login finish", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onAccountAdded = vi.fn();
    const { rerender } = render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    await user.click(screen.getByRole("button", { name: "I've finished logging in" }));
    await waitFor(() => expect(onAccountAdded).toHaveBeenCalled());

    rerender(<AddAccountDialog open={false} onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);

    expect(mockDeleteLocal).not.toHaveBeenCalled();
  });

  it("deletes the provisional account if closed while finishing and the snapshot then fails", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onAccountAdded = vi.fn();
    let rejectSnapshot: (err: Error) => void = () => {};
    mockSnapshotLocal.mockReturnValue(new Promise((_resolve, reject) => { rejectSnapshot = reject; }));
    const { rerender } = render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    await user.click(screen.getByRole("button", { name: "I've finished logging in" }));
    await waitFor(() => expect(mockSnapshotLocal).toHaveBeenCalled());

    // Close mid-flight: the close effect defers to finish()'s catch since runningIdRef still matches.
    rerender(<AddAccountDialog open={false} onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    expect(mockDeleteLocal).not.toHaveBeenCalled();

    rejectSnapshot(new Error("snapshot boom"));
    await waitFor(() => expect(mockDeleteLocal).toHaveBeenCalledWith(mockCreateLocal.mock.calls[0][0]));
    expect(onAccountAdded).not.toHaveBeenCalled();
  });

  it("discards the stale attempt (not the new one) if reopened before a mid-flight finish settles", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onAccountAdded = vi.fn();
    let rejectFirstSnapshot: (err: Error) => void = () => {};
    mockSnapshotLocal.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectFirstSnapshot = reject; }));
    const { rerender } = render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    await user.click(screen.getByRole("button", { name: "I've finished logging in" }));
    await waitFor(() => expect(mockSnapshotLocal).toHaveBeenCalledTimes(1));
    const staleId = mockCreateLocal.mock.calls[0][0];

    // Close, then reopen and start a second attempt before the first snapshot settles.
    rerender(<AddAccountDialog open={false} onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    rerender(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");
    const freshId = mockCreateLocal.mock.calls[1][0];
    expect(freshId).not.toBe(staleId);

    rejectFirstSnapshot(new Error("stale boom"));
    await waitFor(() => expect(mockDeleteLocal).toHaveBeenCalledWith(staleId));

    expect(mockDeleteLocal).not.toHaveBeenCalledWith(freshId);
    expect(screen.queryByText("stale boom")).not.toBeInTheDocument();
  });

  it("discards a stale attempt that succeeds after being superseded by a fresh one, without promoting it", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onAccountAdded = vi.fn();
    let resolveFirstSnapshot: (meta: unknown) => void = () => {};
    mockSnapshotLocal.mockReturnValueOnce(new Promise((resolve) => { resolveFirstSnapshot = resolve; }));
    const { rerender } = render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    await user.click(screen.getByRole("button", { name: "I've finished logging in" }));
    await waitFor(() => expect(mockSnapshotLocal).toHaveBeenCalledTimes(1));
    const staleId = mockCreateLocal.mock.calls[0][0];

    rerender(<AddAccountDialog open={false} onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    rerender(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    resolveFirstSnapshot({ id: staleId, label: "Work", email: "stale@y.z", organizationName: null, displayName: null, createdAt: "1" });
    await waitFor(() => expect(mockDeleteLocal).toHaveBeenCalledWith(staleId));

    expect(onAccountAdded).not.toHaveBeenCalledWith(expect.objectContaining({ email: "stale@y.z" }));
  });

  it("discards the account if the dialog unmounts while a provisional account is still mid-login", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { unmount } = render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");
    const id = mockCreateLocal.mock.calls[0][0];

    unmount();

    expect(mockDeleteLocal).toHaveBeenCalledWith(id);
  });

  it("discards the account if the dialog unmounts while finish() is still awaiting the snapshot", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onAccountAdded = vi.fn();
    let resolveSnapshot: (meta: unknown) => void = () => {};
    mockSnapshotLocal.mockReturnValueOnce(new Promise((resolve) => { resolveSnapshot = resolve; }));
    const { unmount } = render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={onAccountAdded} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");
    const id = mockCreateLocal.mock.calls[0][0];

    await user.click(screen.getByRole("button", { name: "I've finished logging in" }));
    await waitFor(() => expect(mockSnapshotLocal).toHaveBeenCalledTimes(1));

    unmount();
    expect(mockDeleteLocal).not.toHaveBeenCalled();

    resolveSnapshot({ id, label: "Work", email: "w@y.z", organizationName: null, displayName: null, createdAt: "1" });
    await waitFor(() => expect(mockDeleteLocal).toHaveBeenCalledWith(id));
    expect(onAccountAdded).not.toHaveBeenCalled();
  });

  it("shows a toast if discarding the abandoned account fails", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockDeleteLocal.mockRejectedValue(new Error("delete boom"));
    const { rerender } = render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");

    rerender(<AddAccountDialog open={false} onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
  });

  it("does not corrupt a fresh attempt's busy state when a stray poll read from a prior, already-discarded attempt resolves", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let resolveStrayRead: (acc: unknown) => void = () => {};
    mockReadLocal
      .mockResolvedValueOnce(NOT_LOGGED_IN) // startLogin's "before" read for the stale attempt
      .mockReturnValueOnce(new Promise((resolve) => { resolveStrayRead = resolve; })); // its first poll tick
    const { rerender } = render(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");
    const staleId = mockCreateLocal.mock.calls[0][0];

    await vi.advanceTimersByTimeAsync(1500);

    rerender(<AddAccountDialog open={false} onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    await waitFor(() => expect(mockDeleteLocal).toHaveBeenCalledWith(staleId));
    mockDeleteLocal.mockClear();

    rerender(<AddAccountDialog open onOpenChange={vi.fn()} onAccountAdded={vi.fn()} />);
    mockReadLocal.mockResolvedValue(NOT_LOGGED_IN);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");
    expect(screen.getByRole("button", { name: "I've finished logging in" })).toBeEnabled();

    // The stale attempt's stray poll tick finally resolves with a detected login.
    resolveStrayRead(LOGGED_IN("stale@y.z"));
    await waitFor(() => expect(mockDeleteLocal).toHaveBeenCalledWith(staleId));

    expect(screen.getByRole("button", { name: "I've finished logging in" })).toBeEnabled();
  });

  it("does not delete an account that was already promoted when a stray poll tick resolves after the real close", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onAccountAdded = vi.fn();
    let resolveStrayRead: (acc: unknown) => void = () => {};
    mockReadLocal
      .mockResolvedValueOnce(NOT_LOGGED_IN) // startLogin's "before" read
      .mockReturnValueOnce(new Promise((resolve) => { resolveStrayRead = resolve; })); // first poll tick hangs

    function Harness() {
      const [open, setOpen] = useState(true);
      return <AddAccountDialog open={open} onOpenChange={setOpen} onAccountAdded={onAccountAdded} />;
    }
    render(<Harness />);
    await user.type(screen.getByLabelText("Label"), "Work");
    await user.click(screen.getByRole("button", { name: "Continue to login" }));
    await screen.findByTestId("login-terminal");
    const id = mockCreateLocal.mock.calls[0][0];

    await vi.advanceTimersByTimeAsync(1500); // the first poll tick fires and hangs

    await user.click(screen.getByRole("button", { name: "I've finished logging in" }));
    await waitFor(() => expect(onAccountAdded).toHaveBeenCalled());
    expect(mockDeleteLocal).not.toHaveBeenCalled();

    // The stray poll tick from before the close now resolves with a detected login.
    resolveStrayRead(LOGGED_IN("w@y.z"));
    await vi.advanceTimersByTimeAsync(0);

    expect(mockDeleteLocal).not.toHaveBeenCalledWith(id);
  });
});
