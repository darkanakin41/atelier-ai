import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { DiffFileListItem } from "./DiffFileListItem";

describe("DiffFileListItem", () => {
  it("renders the path and status badge", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    expect(screen.getByTitle("src/a.rs")).toBeInTheDocument();
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("calls onSelect when clicked", () => {
    const onSelect = vi.fn();
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("applies selected styling when selected is true", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={true} onSelect={() => {}} />);
    expect(screen.getByRole("button").className.split(" ")).toContain("bg-surface-2");
    expect(screen.getByRole("button")).toHaveAttribute("aria-current", "true");
  });

  it("does not apply selected styling when selected is false", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    expect(screen.getByRole("button").className.split(" ")).not.toContain("bg-surface-2");
    expect(screen.getByRole("button")).not.toHaveAttribute("aria-current");
  });

  it("calls onSelect (not onOpenFile) on a plain click even when onOpenFile is provided", () => {
    const onSelect = vi.fn();
    const onOpenFile = vi.fn();
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={onSelect} onOpenFile={onOpenFile} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it("calls onOpenFile (not onSelect) on ctrl-click", () => {
    const onSelect = vi.fn();
    const onOpenFile = vi.fn();
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={onSelect} onOpenFile={onOpenFile} />);
    fireEvent.click(screen.getByRole("button"), { ctrlKey: true });
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("calls onOpenFile (not onSelect) on meta-click", () => {
    const onSelect = vi.fn();
    const onOpenFile = vi.fn();
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={onSelect} onOpenFile={onOpenFile} />);
    fireEvent.click(screen.getByRole("button"), { metaKey: true });
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("ctrl-click falls back to onSelect when onOpenFile is not provided", () => {
    const onSelect = vi.fn();
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button"), { ctrlKey: true });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("shows an 'Open file' context-menu item that calls onOpenFile when onOpenFile is provided", async () => {
    const onOpenFile = vi.fn();
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} onOpenFile={onOpenFile} />);
    fireEvent.contextMenu(screen.getByRole("button"));
    fireEvent.click(await screen.findByText("Open file"));
    expect(onOpenFile).toHaveBeenCalledTimes(1);
  });

  it("does not wrap the row in a context menu when onOpenFile is not provided", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    fireEvent.contextMenu(screen.getByRole("button"));
    expect(screen.queryByText("Open file")).not.toBeInTheDocument();
  });

  it("shows the added and removed counts when both are given", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} added={3} removed={1} />);
    expect(screen.getByText("+3")).toBeInTheDocument();
    expect(screen.getByText("-1")).toBeInTheDocument();
  });

  it("shows only the added count when there are no removals", () => {
    render(<DiffFileListItem path="src/a.rs" status="A" selected={false} onSelect={() => {}} added={5} removed={0} />);
    expect(screen.getByText("+5")).toBeInTheDocument();
    expect(screen.queryByText(/^-/)).not.toBeInTheDocument();
  });

  it("renders no counts when added and removed are both zero", () => {
    render(<DiffFileListItem path="src/renamed.rs" status="R" selected={false} onSelect={() => {}} added={0} removed={0} />);
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^-/)).not.toBeInTheDocument();
  });

  it("renders no counts when added/removed are not provided", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
  });

  it("renders no stage toggle when onToggleStage is not provided", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("shows a 'Stage' toggle when unstaged, and calls onToggleStage without triggering onSelect", () => {
    const onSelect = vi.fn();
    const onToggleStage = vi.fn();
    render(
      <DiffFileListItem path="src/a.rs" status="M" selected={false} stageState="unstaged" stageAction="stage" onSelect={onSelect} onToggleStage={onToggleStage} />,
    );
    const toggle = screen.getByRole("button", { name: "Stage src/a.rs" });
    fireEvent.click(toggle);
    expect(onToggleStage).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("shows an 'Unstage' toggle when staged", () => {
    const onToggleStage = vi.fn();
    render(
      <DiffFileListItem path="src/a.rs" status="M" selected={false} stageState="staged" stageAction="unstage" onSelect={() => {}} onToggleStage={onToggleStage} />,
    );
    const toggle = screen.getByRole("button", { name: "Unstage src/a.rs" });
    fireEvent.click(toggle);
    expect(onToggleStage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["staged", "unstage", "Unstage src/a.rs", "Staged", "lucide-square-check"],
    ["partly-staged", "stage-rest", "Stage the rest of src/a.rs", "Partly staged", "lucide-square-minus"],
    ["partly-staged", "unstage", "Unstage src/a.rs", "Partly staged", "lucide-square-minus"],
    ["unstaged", "stage", "Stage src/a.rs", "Not staged", "lucide-square"],
  ] as const)("shows a %s file's state on its %s toggle", (stageState, stageAction, name, description, icon) => {
    render(
      <DiffFileListItem path="src/a.rs" status="M" selected={false} stageState={stageState} stageAction={stageAction} onSelect={() => {}} onToggleStage={() => {}} />,
    );
    const toggle = screen.getByRole("button", { name });
    expect(toggle).toHaveAccessibleDescription(description);
    expect(toggle.querySelector("svg")).toHaveClass(icon);
  });

  it("renders no discard button when onDiscard is not provided", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    expect(screen.queryByRole("button", { name: "Discard changes to src/a.rs" })).not.toBeInTheDocument();
  });

  it("calls onDiscard from its button without selecting the row", () => {
    const onSelect = vi.fn();
    const onDiscard = vi.fn();
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={onSelect} onDiscard={onDiscard} />);
    fireEvent.click(screen.getByRole("button", { name: "Discard changes to src/a.rs" }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("offers 'Discard changes' in the context menu", async () => {
    const onDiscard = vi.fn();
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} onDiscard={onDiscard} />);
    fireEvent.contextMenu(screen.getAllByRole("button")[0]);
    fireEvent.click(await screen.findByText("Discard changes"));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it("shows a 'Mark reviewed' toggle that calls onToggleReviewed without selecting the row", () => {
    const onSelect = vi.fn();
    const onToggleReviewed = vi.fn();
    render(
      <DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={onSelect} onToggleReviewed={onToggleReviewed} reviewed={false} />,
    );
    const toggle = screen.getByRole("button", { name: "Mark src/a.rs reviewed" });
    expect(toggle.querySelector("svg")).toHaveClass("lucide-circle");
    fireEvent.click(toggle);
    expect(onToggleReviewed).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("shows a Check icon on the toggle and dims the row when reviewed", () => {
    render(
      <DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} onToggleReviewed={() => {}} reviewed />,
    );
    const toggle = screen.getByRole("button", { name: "Mark src/a.rs unreviewed" });
    expect(toggle.querySelector("svg")).toHaveClass("lucide-check");
    const rowButton = screen.getAllByTitle("src/a.rs")[0].closest("button")!;
    expect(rowButton.className.split(" ")).toContain("opacity-60");
  });

  it("does not dim the row when not reviewed", () => {
    render(
      <DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} onToggleReviewed={() => {}} reviewed={false} />,
    );
    const rowButton = screen.getAllByTitle("src/a.rs")[0].closest("button")!;
    expect(rowButton.className.split(" ")).not.toContain("opacity-60");
  });

  it("renders no reviewed toggle when onToggleReviewed is not provided", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    expect(screen.queryByRole("button", { name: /mark .* reviewed/i })).not.toBeInTheDocument();
  });
});
