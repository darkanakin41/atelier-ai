import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { X } from "lucide-react";
import { IconButton } from "./IconButton";

describe("IconButton", () => {
  it("renders the given icon and exposes the label as the accessible name, with no native title attribute", () => {
    render(<IconButton icon={X} label="Close" />);
    const button = screen.getByRole("button", { name: "Close" });
    expect(button).toBeInTheDocument();
    expect(button).not.toHaveAttribute("title");
    expect(button.querySelector(".lucide-x")).toBeInTheDocument();
  });

  it("calls onClick when clicked", async () => {
    const onClick = vi.fn();
    render(<IconButton icon={X} label="Close" onClick={onClick} />);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is disabled when the disabled prop is set", () => {
    render(<IconButton icon={X} label="Close" disabled />);
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
  });

  it("merges a custom className with the base styles", () => {
    render(<IconButton icon={X} label="Close" className="custom-class" />);
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass("custom-class");
  });

  it("applies the smallest icon size class by default (xs)", () => {
    render(<IconButton icon={X} label="Close" />);
    expect(screen.getByRole("button", { name: "Close" }).querySelector("svg")).toHaveClass("size-2.5");
  });

  it("applies the sm size's icon class", () => {
    render(<IconButton icon={X} label="Close" size="sm" />);
    expect(screen.getByRole("button", { name: "Close" }).querySelector("svg")).toHaveClass("size-3");
  });

  it("applies the md size's fixed box and icon classes", () => {
    render(<IconButton icon={X} label="Close" size="md" />);
    const button = screen.getByRole("button", { name: "Close" });
    expect(button).toHaveClass("size-6");
    expect(button.querySelector("svg")).toHaveClass("size-3");
  });

  it("applies the larger icon size class for the lg size variant", () => {
    render(<IconButton icon={X} label="Close" size="lg" />);
    expect(screen.getByRole("button", { name: "Close" }).querySelector("svg")).toHaveClass("size-4");
  });

  it("forwards a ref to the underlying button element", () => {
    let ref: HTMLButtonElement | null = null;
    render(
      <IconButton
        icon={X}
        label="Close"
        ref={(el) => {
          ref = el;
        }}
      />,
    );
    expect(ref).toBeInstanceOf(HTMLButtonElement);
  });
});
