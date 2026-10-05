import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { AsyncStatusIndicator } from "./AsyncStatusIndicator";

describe("AsyncStatusIndicator", () => {
  it("shows a loading spinner and label when status is loading", () => {
    render(<AsyncStatusIndicator status="loading" />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows the first line of the error message inline, not hidden behind a tooltip", async () => {
    render(<AsyncStatusIndicator status="error" error={new Error("boom")} />);
    expect(screen.getByText("Couldn't load — boom")).toBeInTheDocument();
  });

  it("names the subject that failed to load when given", () => {
    render(<AsyncStatusIndicator status="error" error="boom" subject="diff" />);
    expect(screen.getByText("Couldn't load diff — boom")).toBeInTheDocument();
  });

  it("names the subject without a reason", () => {
    render(<AsyncStatusIndicator status="error" subject="diff" />);
    expect(screen.getByText("Couldn't load diff.")).toBeInTheDocument();
  });

  it("truncates the inline message to its first line, keeping the rest in a focusable tooltip", async () => {
    render(<AsyncStatusIndicator status="error" error={new Error("boom\nstack line 2\nstack line 3")} />);
    const errorEl = screen.getByText("Couldn't load — boom");
    expect(errorEl).toBeInTheDocument();

    errorEl.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("boom stack line 2 stack line 3");
  });

  it("shows a generic message with an empty tooltip when no error is given", async () => {
    render(<AsyncStatusIndicator status="error" />);
    const errorEl = screen.getByText("Couldn't load.");

    errorEl.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("");
  });

  it("applies the given className to the loading wrapper", () => {
    render(<AsyncStatusIndicator status="loading" className="border-t" />);
    expect(screen.getByText("Loading…").closest("div")).toHaveClass("border-t");
  });

  it("applies the given className to the error wrapper", () => {
    render(<AsyncStatusIndicator status="error" error={new Error("boom")} className="border-t" />);
    expect(screen.getByText("Couldn't load — boom").closest("div")).toHaveClass("border-t");
  });

  it("does not render a Retry action when onRetry is omitted", () => {
    render(<AsyncStatusIndicator status="error" error={new Error("boom")} />);
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("renders a Retry action that calls onRetry when clicked", () => {
    const onRetry = vi.fn();
    render(<AsyncStatusIndicator status="error" error={new Error("boom")} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("disables the Retry action when retryDisabled is set", () => {
    render(<AsyncStatusIndicator status="error" error={new Error("boom")} onRetry={vi.fn()} retryDisabled />);
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
  });
});
