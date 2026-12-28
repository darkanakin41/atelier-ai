import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useConfirm, type ConfirmOptions } from "./useConfirm";

function Fixture({ onResolve, paneShown }: { onResolve: (v: boolean) => void; paneShown?: boolean }) {
  const { confirm, confirmDialogJsx } = useConfirm(paneShown);
  return (
    <>
      <button
        onClick={() => void confirm({ title: "Are you sure?" }).then(onResolve)}
      >
        Open
      </button>
      {confirmDialogJsx}
    </>
  );
}

function FixtureLabels({ onResolve }: { onResolve: (v: boolean) => void }) {
  const { confirm, confirmDialogJsx } = useConfirm();
  return (
    <>
      <button
        onClick={() =>
          void confirm({ title: "Delete?", confirmLabel: "Delete", cancelLabel: "Keep" }).then(
            onResolve,
          )
        }
      >
        Open
      </button>
      {confirmDialogJsx}
    </>
  );
}

describe("useConfirm", () => {
  it("dialog is not visible initially", () => {
    const onResolve = vi.fn();
    render(<Fixture onResolve={onResolve} />);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("clicking Confirm resolves true", async () => {
    const onResolve = vi.fn();
    render(<Fixture onResolve={onResolve} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Open" })); });

    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    await Promise.resolve();

    expect(onResolve).toHaveBeenCalledWith(true);
  });

  it("clicking Cancel resolves false", async () => {
    const onResolve = vi.fn();
    render(<Fixture onResolve={onResolve} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Open" })); });

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await Promise.resolve();

    expect(onResolve).toHaveBeenCalledWith(false);
  });

  it("runs the alternative and resolves false, once per dialog", async () => {
    const onResolve = vi.fn();
    const onSelect = vi.fn();
    function FixtureAlternative() {
      const { confirm, confirmDialogJsx } = useConfirm();
      return (
        <>
          <button onClick={() => void confirm({ title: "Sure?", alternative: { label: "Another way", onSelect } }).then(onResolve)}>Open</button>
          {confirmDialogJsx}
        </>
      );
    }
    render(<FixtureAlternative />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    fireEvent.click(await screen.findByRole("button", { name: "Another way" }));

    await waitFor(() => expect(onResolve).toHaveBeenCalledExactlyOnceWith(false));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("closes and resolves false when its pane goes out of view", async () => {
    const onResolve = vi.fn();
    const { rerender } = render(<Fixture onResolve={onResolve} paneShown />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByRole("alertdialog");

    rerender(<Fixture onResolve={onResolve} paneShown={false} />);
    await waitFor(() => expect(onResolve).toHaveBeenCalledExactlyOnceWith(false));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("uses custom labels when provided", async () => {
    const onResolve = vi.fn();
    render(<FixtureLabels onResolve={onResolve} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "Open" })); });

    expect(await screen.findByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep" })).toBeInTheDocument();
  });

  it("returns a referentially stable confirm across re-renders", () => {
    const seen: Array<(o: { title: string }) => Promise<boolean>> = [];
    let forceRender!: () => void;

    function StableFixture() {
      const { confirm } = useConfirm();
      const [, setTick] = useState(0);
      forceRender = () => setTick((t) => t + 1);
      seen.push(confirm);
      return null;
    }

    render(<StableFixture />);
    act(() => { forceRender(); });

    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[seen.length - 1]).toBe(seen[0]);
  });

  it("hook resets cleanly between sequential calls", async () => {
    const onResolve1 = vi.fn();
    const onResolve2 = vi.fn();

    function DoubleFixture() {
      const { confirm, confirmDialogJsx } = useConfirm();
      return (
        <>
          <button onClick={() => void confirm({ title: "First?" }).then(onResolve1)}>First</button>
          <button onClick={() => void confirm({ title: "Second?" }).then(onResolve2)}>Second</button>
          {confirmDialogJsx}
        </>
      );
    }

    render(<DoubleFixture />);

    // First call: open, confirm, resolves true
    act(() => { fireEvent.click(screen.getByRole("button", { name: "First" })); });
    expect(screen.getByText("First?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await Promise.resolve();
    expect(onResolve1).toHaveBeenCalledWith(true);

    // Second call: hook resets cleanly, new options render
    act(() => { fireEvent.click(screen.getByRole("button", { name: "Second" })); });
    expect(screen.getByText("Second?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await Promise.resolve();
    expect(onResolve2).toHaveBeenCalledWith(true);
  });

  describe("keyboard focus", () => {
    let ask: (options: ConfirmOptions) => Promise<boolean>;

    function TerminalFixture({ onKeyDown }: { onKeyDown: () => void }) {
      const { confirm, confirmDialogJsx } = useConfirm();
      ask = confirm;
      return (
        <>
          <textarea aria-label="Terminal input" onKeyDown={onKeyDown} />
          {confirmDialogJsx}
        </>
      );
    }

    async function openOverTerminal(options: ConfirmOptions) {
      const onTerminalKey = vi.fn();
      render(<TerminalFixture onKeyDown={onTerminalKey} />);
      const terminal = screen.getByLabelText("Terminal input");
      terminal.focus();
      let answer!: Promise<boolean>;
      act(() => { answer = ask(options); });
      await screen.findByRole("alertdialog");
      return { onTerminalKey, terminal, answer };
    }

    it.each([true, false])("starts on the safe button (destructive: %s)", async (destructive) => {
      await openOverTerminal({ title: "Close running session?", destructive });
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    });

    it.each(["{Enter}", "{Escape}"])("answers %s itself and gives focus back", async (key) => {
      const { onTerminalKey, terminal, answer } = await openOverTerminal({
        title: "Close running session?",
        destructive: true,
      });

      await userEvent.keyboard(key);

      expect(await answer).toBe(false);
      expect(onTerminalKey).not.toHaveBeenCalled();
      await waitFor(() => expect(terminal).toHaveFocus());
    });

    it("gives focus back after confirming", async () => {
      const { onTerminalKey, terminal, answer } = await openOverTerminal({ title: "Discard?" });

      await userEvent.tab();
      await userEvent.keyboard("{Enter}");

      expect(await answer).toBe(true);
      expect(onTerminalKey).not.toHaveBeenCalled();
      await waitFor(() => expect(terminal).toHaveFocus());
    });

    it("leaves focus where the confirmed action put it", async () => {
      const { terminal, answer } = await openOverTerminal({ title: "Discard?" });
      const elsewhere = document.body.appendChild(document.createElement("button"));
      void answer.then(() => elsewhere.focus());

      await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

      expect(terminal).not.toHaveFocus();
      expect(elsewhere).toHaveFocus();
      elsewhere.remove();
    });
  });
});

it("reads the details out with the description", async () => {
  function WithDetails() {
    const { confirm, confirmDialogJsx } = useConfirm();
    return (
      <>
        <button onClick={() => void confirm({ title: "Remove?", description: "/wt", details: <p>.env.local goes too</p> })}>Open</button>
        {confirmDialogJsx}
      </>
    );
  }
  render(<WithDetails />);
  await userEvent.click(screen.getByText("Open"));
  expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(/\/wt.*\.env\.local goes too/);
});
