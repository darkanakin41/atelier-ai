import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { useConfirmedPaneClose } from "./useConfirmedPaneClose";
import type { SessionStatus } from "@/lib/sessionStatus";

function Fixture({ status, onConfirmedClose }: { status: SessionStatus; onConfirmedClose: () => void }) {
  const { requestClose, confirmDialogJsx } = useConfirmedPaneClose();
  return (
    <>
      <button onClick={() => requestClose(status, onConfirmedClose)}>Close</button>
      {confirmDialogJsx}
    </>
  );
}

describe("useConfirmedPaneClose", () => {
  it.each(["idle", "done"] as const)("closes immediately (no confirm dialog) when %s", (status) => {
    const onConfirmedClose = vi.fn();
    render(<Fixture status={status} onConfirmedClose={onConfirmedClose} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Close" })); });

    expect(onConfirmedClose).toHaveBeenCalledTimes(1);
  });

  it("prompts to confirm for a status that needs confirmation, then closes on confirm", async () => {
    const onConfirmedClose = vi.fn();
    render(<Fixture status="working" onConfirmedClose={onConfirmedClose} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Close" })); });
    expect(onConfirmedClose).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    await Promise.resolve();

    expect(onConfirmedClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["working", "Close running session?", "The agent is still working. Closing will terminate it."],
    ["blocked", "Close running session?", "The agent needs you. Closing will terminate it."],
  ] as [SessionStatus, string, string][])("uses status-aware copy for %s", async (status, title, description) => {
    render(<Fixture status={status} onConfirmedClose={vi.fn()} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Close" })); });

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(title);
    expect(dialog).toHaveTextContent(description);
  });

  it("cancelling the confirm dialog closes nothing", async () => {
    const onConfirmedClose = vi.fn();
    render(<Fixture status="working" onConfirmedClose={onConfirmedClose} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Close" })); });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await Promise.resolve();

    expect(onConfirmedClose).not.toHaveBeenCalled();
  });
});
