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

  it("applies hit-slop to the xs size so the tap target clears 24px", () => {
    render(<IconButton icon={X} label="Close" size="xs" />);
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass("relative", "after:absolute", "after:-inset-1.5");
  });

  it("applies a smaller hit-slop inset for the sm size", () => {
    render(<IconButton icon={X} label="Close" size="sm" />);
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass("relative", "after:absolute", "after:-inset-1");
  });

  it("does not apply hit-slop to the md/lg sizes, which already have a >=24px box", () => {
    render(<IconButton icon={X} label="Close" size="md" />);
    expect(screen.getByRole("button", { name: "Close" })).not.toHaveClass("after:absolute");
  });

  it("renders no dot indicator by default", () => {
    render(<IconButton icon={X} label="Close" />);
    expect(screen.getByRole("button", { name: "Close" }).querySelector('span[aria-hidden="true"]')).toBeNull();
  });

  it("renders a dot indicator when dot is true", () => {
    render(<IconButton icon={X} label="Close" dot />);
    expect(screen.getByRole("button", { name: "Close" }).querySelector('span[aria-hidden="true"]')).not.toBeNull();
  });

  it("does not render a dot indicator when dot is false", () => {
    render(<IconButton icon={X} label="Close" dot={false} />);
    expect(screen.getByRole("button", { name: "Close" }).querySelector('span[aria-hidden="true"]')).toBeNull();
  });

  it("does not set aria-current by default", () => {
    render(<IconButton icon={X} label="Close" />);
    expect(screen.getByRole("button", { name: "Close" })).not.toHaveAttribute("aria-current");
  });

  it("marks the button current and styles it distinctly when active", () => {
    render(<IconButton icon={X} label="Close" active />);
    const button = screen.getByRole("button", { name: "Close" });
    expect(button).toHaveAttribute("aria-current", "true");
    expect(button).toHaveClass("bg-primary/10", "text-primary");
  });

  it("omits aria-current and applies no active styling when active is false", () => {
    render(<IconButton icon={X} label="Close" active={false} />);
    const button = screen.getByRole("button", { name: "Close" });
    expect(button).not.toHaveAttribute("aria-current");
    expect(button).not.toHaveClass("bg-primary/10");
  });

  it("does not set aria-pressed by default", () => {
    render(<IconButton icon={X} label="Close" />);
    expect(screen.getByRole("button", { name: "Close" })).not.toHaveAttribute("aria-pressed");
  });

  it("marks the button pressed and styles it distinctly when pressed is true, without aria-current", () => {
    render(<IconButton icon={X} label="Close" pressed />);
    const button = screen.getByRole("button", { name: "Close" });
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).not.toHaveAttribute("aria-current");
    expect(button).toHaveClass("bg-primary/10", "text-primary");
  });

  it("sets aria-pressed to false and applies no pressed styling when pressed is false", () => {
    render(<IconButton icon={X} label="Close" pressed={false} />);
    const button = screen.getByRole("button", { name: "Close" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).not.toHaveClass("bg-primary/10");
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
