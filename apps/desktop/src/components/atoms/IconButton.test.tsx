import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { X } from "lucide-react";
import { IconButton } from "./IconButton";

describe("IconButton", () => {
  it("renders the given icon and title", () => {
    render(<IconButton icon={X} title="Close" />);
    const button = screen.getByTitle("Close");
    expect(button).toBeInTheDocument();
    expect(button.querySelector(".lucide-x")).toBeInTheDocument();
  });

  it("exposes the title as the accessible name", () => {
    render(<IconButton icon={X} title="Close" />);
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("calls onClick when clicked", async () => {
    const onClick = vi.fn();
    render(<IconButton icon={X} title="Close" onClick={onClick} />);
    await userEvent.click(screen.getByTitle("Close"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is disabled when the disabled prop is set", () => {
    render(<IconButton icon={X} title="Close" disabled />);
    expect(screen.getByTitle("Close")).toBeDisabled();
  });

  it("merges a custom className with the base styles", () => {
    render(<IconButton icon={X} title="Close" className="custom-class" />);
    expect(screen.getByTitle("Close")).toHaveClass("custom-class");
  });
});
