import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { MarkupToolbar } from "@/components/molecules/MarkupToolbar";
import type { MarkupTool } from "@/lib/useMarkupEditor";

function renderToolbar(overrides: { tool?: MarkupTool; hasShapes?: boolean } = {}) {
  const onToolChange = vi.fn();
  const onUndo = vi.fn();
  const onClear = vi.fn();
  render(
    <MarkupToolbar
      tool={overrides.tool ?? "rect"}
      onToolChange={onToolChange}
      onUndo={onUndo}
      onClear={onClear}
      hasShapes={overrides.hasShapes ?? false}
    />,
  );
  return { onToolChange, onUndo, onClear };
}

describe("MarkupToolbar", () => {
  it.each([
    ["Rectangle", "rect"],
    ["Arrow", "arrow"],
    ["Freehand pen", "freehand"],
  ])("clicking %s selects the %s tool", (label, tool) => {
    const { onToolChange } = renderToolbar({ tool: "arrow" });

    fireEvent.click(screen.getByRole("button", { name: label }));

    expect(onToolChange).toHaveBeenCalledWith(tool);
  });

  it("marks only the active tool as pressed", () => {
    renderToolbar({ tool: "freehand" });

    expect(screen.getByRole("button", { name: "Freehand pen" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Rectangle" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Arrow" })).toHaveAttribute("aria-pressed", "false");
  });

  it("disables undo and clear with an empty shape list", () => {
    renderToolbar({ hasShapes: false });

    expect(screen.getByRole("button", { name: "Undo last mark" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear all marks" })).toBeDisabled();
  });

  it("undo and clear fire once shapes exist", () => {
    const { onUndo, onClear } = renderToolbar({ hasShapes: true });

    fireEvent.click(screen.getByRole("button", { name: "Undo last mark" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear all marks" }));

    expect(onUndo).toHaveBeenCalledOnce();
    expect(onClear).toHaveBeenCalledOnce();
  });
});
