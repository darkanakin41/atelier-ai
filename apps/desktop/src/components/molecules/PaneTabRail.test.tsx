import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PaneTabRail } from "./PaneTabRail";

const TABS = [
  { id: "tools", glyph: ">" },
  { id: "files", glyph: "/" },
] as const;

describe("PaneTabRail", () => {
  it("renders every tab's id as visible text", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} />);
    expect(screen.getByText("tools")).toBeInTheDocument();
    expect(screen.getByText("files")).toBeInTheDocument();
  });

  it("marks the active tab with aria-current", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="files" onSelect={vi.fn()} />);
    expect(screen.getByText("files").closest("button")).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("tools").closest("button")).not.toHaveAttribute("aria-current");
  });

  it("calls onSelect with the clicked tab's id", () => {
    const onSelect = vi.fn();
    render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={onSelect} />);
    fireEvent.click(screen.getByText("files"));
    expect(onSelect).toHaveBeenCalledWith("files");
  });

  it("renders the utility slot", () => {
    render(
      <PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} utility={<button>util</button>} />,
    );
    expect(screen.getByText("util")).toBeInTheDocument();
  });

  it("renders without a utility prop", () => {
    expect(() =>
      render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} />),
    ).not.toThrow();
    expect(screen.getByText("tools")).toBeInTheDocument();
  });

  it("renders a badge when a tab has a positive count", () => {
    render(
      <PaneTabRail
        tabs={[{ id: "diff", glyph: "±", badge: 3 }]}
        activeTab="diff"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("does not render a badge when the count is zero", () => {
    render(
      <PaneTabRail
        tabs={[{ id: "diff", glyph: "±", badge: 0 }]}
        activeTab="diff"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("does not render a badge when none is provided", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} />);
    expect(screen.queryByTestId("pane-tab-badge")).not.toBeInTheDocument();
  });

  it("gives the badge an accessible label describing the count", () => {
    render(
      <PaneTabRail
        tabs={[{ id: "diff", glyph: "±", badge: 3 }]}
        activeTab="diff"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("3 changed")).toBeInTheDocument();
  });

  it("applies the primary accent to the active tab's glyph", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} />);
    const glyph = screen.getByText(">");
    expect(glyph).toHaveStyle({ color: "var(--primary)" });

    const inactiveGlyph = screen.getByText("/");
    expect(inactiveGlyph.getAttribute("style")).toBeFalsy();
  });
});
