import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip } from "@/test/renderWithProviders";
import { FileText, GitCompare, Play } from "lucide-react";
import { PaneTabRail, shouldCollapseTabRail } from "./PaneTabRail";

const TABS = [
  { id: "run", label: "Run", icon: Play },
  { id: "files", label: "Files", icon: FileText },
] as const;

describe("PaneTabRail", () => {
  it("renders every tab's label as visible text", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={vi.fn()} />);
    expect(screen.getByText("Run")).toBeInTheDocument();
    expect(screen.getByText("Files")).toBeInTheDocument();
  });

  it("marks the active tab with aria-selected", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="files" onSelect={vi.fn()} />);
    expect(screen.getByText("Files").closest("button")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Run").closest("button")).toHaveAttribute("aria-selected", "false");
  });

  it("calls onSelect with the clicked tab's id", () => {
    const onSelect = vi.fn();
    render(<PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={onSelect} />);
    fireEvent.click(screen.getByText("Files"));
    expect(onSelect).toHaveBeenCalledWith("files");
  });

  it("renders a badge when a tab has a positive count", () => {
    render(
      <PaneTabRail
        tabs={[{ id: "diff", label: "Diff", icon: GitCompare, badge: 3 }]}
        activeTab="diff"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("does not render a badge when the count is zero", () => {
    render(
      <PaneTabRail
        tabs={[{ id: "diff", label: "Diff", icon: GitCompare, badge: 0 }]}
        activeTab="diff"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("does not render a badge when none is provided", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={vi.fn()} />);
    expect(screen.queryByTestId("pane-tab-badge")).not.toBeInTheDocument();
  });

  it("gives the badge an accessible label describing the count", () => {
    render(
      <PaneTabRail
        tabs={[{ id: "diff", label: "Diff", icon: GitCompare, badge: 3 }]}
        activeTab="diff"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("3 changed")).toBeInTheDocument();
  });

  it("calls onSelect with the tab's id, not its label", () => {
    const onSelect = vi.fn();
    render(
      <PaneTabRail
        tabs={[{ id: "preview", label: "Browser", icon: Play }]}
        activeTab="preview"
        onSelect={onSelect}
      />,
    );
    expect(screen.queryByText("preview")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Browser"));
    expect(onSelect).toHaveBeenCalledWith("preview");
  });

  it("applies the primary accent to the active tab's icon only", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={vi.fn()} />);
    const activeIcon = screen.getByRole("tab", { name: "Run" }).querySelector("svg");
    const inactiveIcon = screen.getByRole("tab", { name: "Files" }).querySelector("svg");
    expect(activeIcon).toHaveStyle({ color: "var(--primary)" });
    expect(inactiveIcon?.getAttribute("style")).toBeFalsy();
  });

  it("exposes tablist/tab roles wired to aria-selected and aria-controls", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="files" onSelect={vi.fn()} />);
    expect(screen.getByRole("tablist", { name: "Sections" })).toBeInTheDocument();

    const toolsTab = screen.getByRole("tab", { name: "Run" });
    const filesTab = screen.getByRole("tab", { name: "Files" });
    expect(toolsTab).toHaveAttribute("aria-selected", "false");
    expect(filesTab).toHaveAttribute("aria-selected", "true");
    expect(filesTab).toHaveAttribute("id", "pane-tab-files");
    expect(filesTab).toHaveAttribute("aria-controls", "pane-tabpanel-files");
  });

  it("gives only the active tab a zero tabindex (roving tabindex)", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={vi.fn()} />);
    expect(screen.getByRole("tab", { name: "Run" })).toHaveAttribute("tabIndex", "0");
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("tabIndex", "-1");
  });

  it("moves selection and focus to the next tab on ArrowRight", () => {
    const onSelect = vi.fn();
    render(<PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={onSelect} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Run" }), { key: "ArrowRight" });
    expect(onSelect).toHaveBeenCalledWith("files");
  });

  it("wraps around to the last tab on ArrowLeft from the first tab", () => {
    const onSelect = vi.fn();
    render(<PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={onSelect} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Run" }), { key: "ArrowLeft" });
    expect(onSelect).toHaveBeenCalledWith("files");
  });

  it("wraps around to the first tab on ArrowRight from the last tab", () => {
    const onSelect = vi.fn();
    render(<PaneTabRail tabs={[...TABS]} activeTab="files" onSelect={onSelect} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Files" }), { key: "ArrowRight" });
    expect(onSelect).toHaveBeenCalledWith("run");
  });

  it("collapses to icon-only tabs with an accessible label when collapsed", () => {
    renderWithTooltip(
      <PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={vi.fn()} collapsed />,
    );
    expect(screen.queryByText("Run")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Run" })).toBeInTheDocument();
  });

  it("does not hide labels when not collapsed", () => {
    render(<PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={vi.fn()} />);
    expect(screen.getByText("Run")).toBeInTheDocument();
  });

  it("folds the badge count into the accessible label when collapsed", () => {
    renderWithTooltip(
      <PaneTabRail
        tabs={[{ id: "diff", label: "Diff", icon: GitCompare, badge: 3 }]}
        activeTab="diff"
        onSelect={vi.fn()}
        collapsed
      />,
    );
    expect(screen.getByRole("tab", { name: "Diff, 3 changed" })).toBeInTheDocument();
  });

  it("wraps instead of scrolling horizontally, collapsed or not", () => {
    const { unmount } = render(<PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={vi.fn()} />);
    expect(screen.getByRole("tablist")).toHaveClass("flex-wrap");
    expect(screen.getByRole("tablist")).not.toHaveClass("overflow-x-auto");
    unmount();
    renderWithTooltip(<PaneTabRail tabs={[...TABS]} activeTab="run" onSelect={vi.fn()} collapsed />);
    expect(screen.getByRole("tablist")).toHaveClass("flex-wrap");
  });

  describe("Home/End keys", () => {
    const THREE = [
      ...TABS,
      { id: "diff", label: "Diff", icon: GitCompare },
    ];

    it("moves selection and focus to the first tab on Home", () => {
      const onSelect = vi.fn();
      render(<PaneTabRail tabs={THREE} activeTab="diff" onSelect={onSelect} />);
      fireEvent.keyDown(screen.getByRole("tab", { name: "Diff" }), { key: "Home" });
      expect(onSelect).toHaveBeenCalledWith("run");
      expect(screen.getByRole("tab", { name: "Run" })).toHaveFocus();
    });

    it("moves selection and focus to the last tab on End", () => {
      const onSelect = vi.fn();
      render(<PaneTabRail tabs={THREE} activeTab="run" onSelect={onSelect} />);
      fireEvent.keyDown(screen.getByRole("tab", { name: "Run" }), { key: "End" });
      expect(onSelect).toHaveBeenCalledWith("diff");
      expect(screen.getByRole("tab", { name: "Diff" })).toHaveFocus();
    });

    it("ignores unrelated keys", () => {
      const onSelect = vi.fn();
      render(<PaneTabRail tabs={THREE} activeTab="run" onSelect={onSelect} />);
      fireEvent.keyDown(screen.getByRole("tab", { name: "Run" }), { key: "a" });
      expect(onSelect).not.toHaveBeenCalled();
    });
  });

  describe("shouldCollapseTabRail", () => {
    it("keeps icon + label at the default panel width and down to ~360px", () => {
      expect(shouldCollapseTabRail(430)).toBe(false);
      expect(shouldCollapseTabRail(360)).toBe(false);
    });

    it("collapses to icon-only below the threshold", () => {
      expect(shouldCollapseTabRail(339)).toBe(true);
    });
  });

  it("marks an unreadable count as unknown, in both layouts", () => {
    const tabs = [{ id: "diff", label: "Diff", icon: GitCompare, badge: "unknown" as const }];
    const { unmount } = render(<PaneTabRail tabs={tabs} activeTab="diff" onSelect={vi.fn()} />);
    expect(screen.getByRole("img", { name: "Couldn't read changes" })).toHaveTextContent("?");
    unmount();
    renderWithTooltip(<PaneTabRail tabs={tabs} activeTab="diff" onSelect={vi.fn()} collapsed />);
    expect(screen.getByRole("tab", { name: "Diff, couldn't read changes" })).toBeInTheDocument();
  });
});
