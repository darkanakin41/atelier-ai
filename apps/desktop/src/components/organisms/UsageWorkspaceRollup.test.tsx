import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { UsageWorkspaceRollup } from "./UsageWorkspaceRollup";

const ROLLUP = [
  { label: "Frontend", cost: 10 },
  { label: "Backend", cost: 5 },
  { label: "Other", cost: 1 },
];

describe("UsageWorkspaceRollup", () => {
  it("renders one bar per workspace with its cost label", () => {
    render(<UsageWorkspaceRollup rollup={ROLLUP} selected={null} onSelect={vi.fn()} />);
    expect(screen.getByText("Frontend")).toBeInTheDocument();
    expect(screen.getByText("$10.00")).toBeInTheDocument();
    expect(screen.getByText("$5.00")).toBeInTheDocument();
  });

  it("selects a workspace on click", () => {
    const onSelect = vi.fn();
    render(<UsageWorkspaceRollup rollup={ROLLUP} selected={null} onSelect={onSelect} />);
    fireEvent.click(screen.getByText("Frontend"));
    expect(onSelect).toHaveBeenCalledWith("Frontend");
  });

  it("clicking the already-selected workspace clears the filter", () => {
    const onSelect = vi.fn();
    render(<UsageWorkspaceRollup rollup={ROLLUP} selected="Frontend" onSelect={onSelect} />);
    fireEvent.click(screen.getByText("Frontend"));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("marks the selected bar as pressed", () => {
    render(<UsageWorkspaceRollup rollup={ROLLUP} selected="Backend" onSelect={vi.fn()} />);
    expect(screen.getByText("Backend").closest("button")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Frontend").closest("button")).toHaveAttribute("aria-pressed", "false");
  });

  it("renders nothing when the rollup is empty", () => {
    const { container } = render(<UsageWorkspaceRollup rollup={[]} selected={null} onSelect={vi.fn()} />);
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("renders the synthetic Other bucket as non-interactive, not as a clickable bar", () => {
    const onSelect = vi.fn();
    const rollup = [{ label: "Frontend", cost: 10 }, { label: "Other", cost: 3, isOther: true as const }];
    render(<UsageWorkspaceRollup rollup={rollup} selected={null} onSelect={onSelect} />);
    expect(screen.getByText("Other").closest("button")).toBeNull();
    fireEvent.click(screen.getByText("Other"));
    expect(onSelect).not.toHaveBeenCalled();
  });
});
