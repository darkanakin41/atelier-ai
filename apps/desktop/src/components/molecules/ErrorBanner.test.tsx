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
});
