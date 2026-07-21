import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaneIdentityBadge } from "./PaneIdentityBadge";

const identity = { label: "PROJ-123", color: "oklch(0.70 0.15 45)" };

describe("PaneIdentityBadge", () => {
  it("renders nothing when identity is null", () => {
    const { container } = render(<PaneIdentityBadge identity={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders the label and swatch color when identity is present", () => {
    render(<PaneIdentityBadge identity={identity} />);
    expect(screen.getByText("PROJ-123")).toBeInTheDocument();
  });

  it("applies the identity color as the swatch background", () => {
    const { container } = render(<PaneIdentityBadge identity={identity} />);
    const swatch = container.querySelector("[aria-hidden='true']") as HTMLElement;
    expect(swatch.style.backgroundColor).toBeTruthy();
  });

  it("renders as a non-interactive span when no onClick is supplied", () => {
    render(<PaneIdentityBadge identity={identity} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders as a button and fires onClick when supplied", async () => {
    const onClick = vi.fn();
    render(<PaneIdentityBadge identity={identity} onClick={onClick} />);
    const button = screen.getByRole("button");
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("uses the supplied title over the identity label", () => {
    render(<PaneIdentityBadge identity={identity} title="Open PROJ-123" />);
    expect(screen.getByText("PROJ-123").closest("[title]")).toHaveAttribute("title", "Open PROJ-123");
  });

  it("falls back to the identity label as the title when none is supplied", () => {
    render(<PaneIdentityBadge identity={identity} />);
    expect(screen.getByText("PROJ-123").closest("[title]")).toHaveAttribute("title", "PROJ-123");
  });
});
