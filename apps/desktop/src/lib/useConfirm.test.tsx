import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { useConfirm } from "./useConfirm";

function Fixture({ onResolve }: { onResolve: (v: boolean) => void }) {
  const { confirm, confirmDialogJsx } = useConfirm();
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
});
