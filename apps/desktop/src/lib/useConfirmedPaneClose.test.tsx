import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { useConfirmedPaneClose } from "./useConfirmedPaneClose";
import type { SessionStatus } from "@/lib/sessionStatus";

const { mockAnnounce } = vi.hoisted(() => ({ mockAnnounce: vi.fn() }));
vi.mock("@/store/announcer", () => ({
  useAnnouncer: { getState: () => ({ announce: mockAnnounce }) },
}));

function Fixture({ status, onConfirmedClose }: { status: SessionStatus; onConfirmedClose: () => void }) {
  const { requestClose, confirmDialogJsx } = useConfirmedPaneClose();
  return (
    <>
      <button onClick={() => requestClose(status, onConfirmedClose)}>Close</button>
      {confirmDialogJsx}
    </>
  );
}

beforeEach(() => {
  mockAnnounce.mockClear();
});

describe("useConfirmedPaneClose", () => {
  it("closes immediately (no confirm dialog) for a status that doesn't need confirmation", () => {
    const onConfirmedClose = vi.fn();
    render(<Fixture status="idle" onConfirmedClose={onConfirmedClose} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Close" })); });

    expect(onConfirmedClose).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("prompts to confirm for a status that needs confirmation, then closes and announces on confirm", async () => {
    const onConfirmedClose = vi.fn();
    render(<Fixture status="working" onConfirmedClose={onConfirmedClose} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Close" })); });
    expect(onConfirmedClose).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    await Promise.resolve();

    expect(onConfirmedClose).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).toHaveBeenCalledWith("Session closed");
  });

  it.each([
    ["working", "Close running session?", "The agent is still working. Closing will terminate it."],
    ["blocked", "Close running session?", "The agent is waiting on you. Closing will terminate it."],
    ["done", "Close finished session?", "The agent has finished, but its output may still be useful. Closing the pane discards it."],
  ] as [SessionStatus, string, string][])("uses status-aware copy for %s", async (status, title, description) => {
    render(<Fixture status={status} onConfirmedClose={vi.fn()} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Close" })); });

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(title);
    expect(dialog).toHaveTextContent(description);
  });

  it("confirms before closing a done session", async () => {
    const onConfirmedClose = vi.fn();
    render(<Fixture status="done" onConfirmedClose={onConfirmedClose} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Close" })); });
    expect(onConfirmedClose).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    await Promise.resolve();

    expect(onConfirmedClose).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).toHaveBeenCalledWith("Session closed");
  });

  it("cancelling the confirm dialog closes nothing and announces nothing", async () => {
    const onConfirmedClose = vi.fn();
    render(<Fixture status="working" onConfirmedClose={onConfirmedClose} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Close" })); });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await Promise.resolve();

    expect(onConfirmedClose).not.toHaveBeenCalled();
    expect(mockAnnounce).not.toHaveBeenCalled();
  });
});
