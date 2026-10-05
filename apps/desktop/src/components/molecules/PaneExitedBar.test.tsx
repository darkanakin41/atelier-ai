import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PaneExitedBar } from "./PaneExitedBar";

describe("PaneExitedBar", () => {
  it("shows the exit code", () => {
    render(<PaneExitedBar exitCode={2} onRestart={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Process exited (code 2)");
  });

  it("says the code is unknown, in a neutral tone, when it isn't known", () => {
    const { container } = render(<PaneExitedBar onRestart={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent(/^Process exited \(code unknown\)$/);
    expect(container.firstChild).toHaveClass("border-border/40");
  });

  it("uses a neutral tone for a clean exit and danger for a failed one", () => {
    const { container, rerender } = render(<PaneExitedBar exitCode={0} onRestart={vi.fn()} onClose={vi.fn()} />);
    expect(container.firstChild).toHaveClass("border-border/40");
    rerender(<PaneExitedBar exitCode={1} onRestart={vi.fn()} onClose={vi.fn()} />);
    expect(container.firstChild).toHaveClass("border-destructive/40");
  });

  it("invokes Restart and Close without bubbling to the pane's focus handler", () => {
    const onRestart = vi.fn();
    const onClose = vi.fn();
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <PaneExitedBar exitCode={1} onRestart={onRestart} onClose={onClose} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onRestart).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onParentClick).not.toHaveBeenCalled();
  });
});
