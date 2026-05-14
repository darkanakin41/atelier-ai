import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ErrorBoundary } from "./ErrorBoundary";

const bomb = { shouldThrow: true };

function Bomb() {
  if (bomb.shouldThrow) throw new Error("test explosion");
  return <div>safe content</div>;
}

describe("ErrorBoundary", () => {
  it("renders children when there is no error", () => {
    bomb.shouldThrow = false;
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByText("safe content")).toBeInTheDocument();
  });

  it("catches a child render error and shows the error message", () => {
    bomb.shouldThrow = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByText("test explosion")).toBeInTheDocument();
    spy.mockRestore();
  });

  it("shows custom label when provided", () => {
    bomb.shouldThrow = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary label="Render failed">
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByText("Render failed")).toBeInTheDocument();
    spy.mockRestore();
  });

  it("shows default 'Error' label when no label is provided", () => {
    bomb.shouldThrow = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByText("Error")).toBeInTheDocument();
    spy.mockRestore();
  });

  it("clears the error and re-renders children when Retry is clicked", () => {
    bomb.shouldThrow = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByText("test explosion")).toBeInTheDocument();

    bomb.shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    expect(screen.getByText("safe content")).toBeInTheDocument();
    spy.mockRestore();
  });
});
