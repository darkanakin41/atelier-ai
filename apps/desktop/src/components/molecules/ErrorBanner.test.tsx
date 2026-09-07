import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ErrorBanner } from "./ErrorBanner";

describe("ErrorBanner", () => {
  it("renders the message inside a role=alert element", () => {
    render(<ErrorBanner message="Something went wrong" onDismiss={vi.fn()} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Something went wrong");
  });

  it("calls onDismiss when the dismiss button is clicked", () => {
    const onDismiss = vi.fn();
    render(<ErrorBanner message="Oops" onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss error" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders no dismiss button when onDismiss is omitted", () => {
    render(<ErrorBanner message="Oops" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("truncates the message by default", () => {
    render(<ErrorBanner message="A very long error message" />);
    expect(screen.getByRole("alert").className).toMatch(/\btruncate\b/);
  });

  it("wraps the full message instead of truncating it when wrap is set (#488)", () => {
    render(<ErrorBanner message="A very long error message that must stay fully readable" wrap />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("A very long error message that must stay fully readable");
    expect(alert.className).not.toMatch(/\btruncate\b/);
    expect(alert.className).toMatch(/\bwhitespace-normal\b/);
  });
});
