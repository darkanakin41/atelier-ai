import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip } from "@/test/renderWithProviders";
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

  it("marks the active tab with aria-selected", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="files" onSelect={vi.fn()} />);
    expect(screen.getByText("files").closest("button")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("tools").closest("button")).toHaveAttribute("aria-selected", "false");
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

  it("renders a tab's label override instead of its id when provided", () => {
    const onSelect = vi.fn();
    render(
      <PaneTabRail
        tabs={[{ id: "preview", glyph: "◎", label: "browser" }]}
        activeTab="preview"
        onSelect={onSelect}
      />,
    );
    expect(screen.getByText("browser")).toBeInTheDocument();
    expect(screen.queryByText("preview")).not.toBeInTheDocument();
    // onSelect must still receive the tab's id, not its label — label is display-only.
    fireEvent.click(screen.getByText("browser"));
    expect(onSelect).toHaveBeenCalledWith("preview");
  });

  it("applies the primary accent to the active tab's glyph", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} />);
    const glyph = screen.getByText(">");
    expect(glyph).toHaveStyle({ color: "var(--primary)" });

    const inactiveGlyph = screen.getByText("/");
    expect(inactiveGlyph.getAttribute("style")).toBeFalsy();
  });

  it("exposes tablist/tab roles wired to aria-selected and aria-controls", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="files" onSelect={vi.fn()} />);
    expect(screen.getByRole("tablist", { name: "Sections" })).toBeInTheDocument();

    const toolsTab = screen.getByRole("tab", { name: "tools" });
    const filesTab = screen.getByRole("tab", { name: "files" });
    expect(toolsTab).toHaveAttribute("aria-selected", "false");
    expect(filesTab).toHaveAttribute("aria-selected", "true");
    expect(filesTab).toHaveAttribute("id", "pane-tab-files");
    expect(filesTab).toHaveAttribute("aria-controls", "pane-tabpanel-files");
  });

  it("gives only the active tab a zero tabindex (roving tabindex)", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} />);
    expect(screen.getByRole("tab", { name: "tools" })).toHaveAttribute("tabIndex", "0");
    expect(screen.getByRole("tab", { name: "files" })).toHaveAttribute("tabIndex", "-1");
  });

  it("moves selection and focus to the next tab on ArrowRight", () => {
    const onSelect = vi.fn();
    render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={onSelect} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "tools" }), { key: "ArrowRight" });
    expect(onSelect).toHaveBeenCalledWith("files");
  });

  it("wraps around to the last tab on ArrowLeft from the first tab", () => {
    const onSelect = vi.fn();
    render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={onSelect} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "tools" }), { key: "ArrowLeft" });
    expect(onSelect).toHaveBeenCalledWith("files");
  });

  it("wraps around to the first tab on ArrowRight from the last tab", () => {
    const onSelect = vi.fn();
    render(<PaneTabRail tabs={[...TABS]} activeTab="files" onSelect={onSelect} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "files" }), { key: "ArrowRight" });
    expect(onSelect).toHaveBeenCalledWith("tools");
  });

  it("collapses to glyph-only tabs with an accessible label when collapsed", () => {
    renderWithTooltip(
      <PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} collapsed />,
    );
    expect(screen.queryByText("tools")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "tools" })).toBeInTheDocument();
  });

  it("does not hide labels when not collapsed", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} />);
    expect(screen.getByText("tools")).toBeInTheDocument();
  });

  it("folds the badge count into the accessible label when collapsed", () => {
    renderWithTooltip(
      <PaneTabRail
        tabs={[{ id: "diff", glyph: "±", badge: 3 }]}
        activeTab="diff"
        onSelect={vi.fn()}
        collapsed
      />,
    );
    expect(screen.getByRole("tab", { name: "diff, 3 changed" })).toBeInTheDocument();
  });

  it("allows horizontal scroll as a fallback when not collapsed", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} />);
    expect(screen.getByRole("tablist")).toHaveClass("overflow-x-auto");
  });

  it("does not allow horizontal scroll when collapsed, since glyphs always fit", () => {
    renderWithTooltip(
      <PaneTabRail tabs={[...TABS]} activeTab="tools" onSelect={vi.fn()} collapsed />,
    );
    expect(screen.getByRole("tablist")).not.toHaveClass("overflow-x-auto");
  });
});
