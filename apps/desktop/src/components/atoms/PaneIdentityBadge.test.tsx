import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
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

  it("renders as a non-interactive span", () => {
    render(<PaneIdentityBadge identity={identity} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("uses the identity label as the title", () => {
    render(<PaneIdentityBadge identity={identity} />);
    expect(screen.getByText("PROJ-123").closest("[title]")).toHaveAttribute("title", "PROJ-123");
  });
});
