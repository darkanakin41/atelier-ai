import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { GitStatusChip } from "./GitStatusChip";

describe("GitStatusChip", () => {
  it("renders the status letter", () => {
    render(<GitStatusChip status="M" />);
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("uses the pulse color for added files", () => {
    render(<GitStatusChip status="A" />);
    expect(screen.getByText("A")).toHaveStyle({ color: "var(--pulse)" });
  });

  it("uses the destructive color for deleted files", () => {
    render(<GitStatusChip status="D" />);
    expect(screen.getByText("D")).toHaveStyle({ color: "var(--destructive)" });
  });

  it("uses the muted color for untracked files", () => {
    render(<GitStatusChip status="?" />);
    expect(screen.getByText("?")).toHaveStyle({ color: "var(--muted-foreground)" });
  });

  it("falls back to the primary accent color for other statuses", () => {
    render(<GitStatusChip status="R" />);
    expect(screen.getByText("R")).toHaveStyle({ color: "var(--primary)" });
  });

  it("tints the background with a color-mix of the status color", () => {
    render(<GitStatusChip status="M" />);
    expect(screen.getByText("M")).toHaveStyle({
      backgroundColor: "color-mix(in srgb, var(--primary) 16%, transparent)",
    });
  });

  it("applies a passed className", () => {
    render(<GitStatusChip status="M" className="custom-class" />);
    expect(screen.getByText("M")).toHaveClass("custom-class");
  });
});
