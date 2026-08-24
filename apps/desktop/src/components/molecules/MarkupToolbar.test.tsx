import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { MarkupToolbar } from "@/components/molecules/MarkupToolbar";
import type { MarkupColor, MarkupStrokeWidth } from "@/lib/markupShapes";
import type { MarkupTool } from "@/lib/useMarkupEditor";

function renderToolbar(
  overrides: {
    tool?: MarkupTool;
    color?: MarkupColor;
    strokeWidth?: MarkupStrokeWidth;
    canUndo?: boolean;
    canRedo?: boolean;
  } = {},
) {
  const onToolChange = vi.fn();
  const onColorChange = vi.fn();
  const onStrokeWidthChange = vi.fn();
  const onUndo = vi.fn();
  const onRedo = vi.fn();
  const onClear = vi.fn();
  render(
    <MarkupToolbar
      tool={overrides.tool ?? "rect"}
      onToolChange={onToolChange}
      color={overrides.color ?? "orange"}
      onColorChange={onColorChange}
      strokeWidth={overrides.strokeWidth ?? 2}
      onStrokeWidthChange={onStrokeWidthChange}
      onUndo={onUndo}
      onRedo={onRedo}
      onClear={onClear}
      canUndo={overrides.canUndo ?? false}
      canRedo={overrides.canRedo ?? false}
    />,
  );
  return { onToolChange, onColorChange, onStrokeWidthChange, onUndo, onRedo, onClear };
}

describe("MarkupToolbar", () => {
  it.each([
    ["Rectangle", "rect"],
    ["Arrow", "arrow"],
    ["Freehand pen", "freehand"],
    ["Numbered pin", "pin"],
    ["Text", "text"],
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
    expect(screen.getByRole("button", { name: "Numbered pin" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Text" })).toHaveAttribute("aria-pressed", "false");
  });

  it.each([
    ["Orange", "orange"],
    ["Red", "red"],
    ["Blue", "blue"],
  ])("clicking %s selects the %s colour", (label, color) => {
    const { onColorChange } = renderToolbar({ color: "orange" });

    fireEvent.click(screen.getByRole("button", { name: label }));

    expect(onColorChange).toHaveBeenCalledWith(color);
  });

  it("marks only the active colour as pressed", () => {
    renderToolbar({ color: "blue" });

    expect(screen.getByRole("button", { name: "Blue" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Orange" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "false");
  });

  it.each([
    ["Thin stroke", 2],
    ["Thick stroke", 5],
  ])("clicking %s selects that stroke width", (label, width) => {
    const { onStrokeWidthChange } = renderToolbar({ strokeWidth: 2 });

    fireEvent.click(screen.getByRole("button", { name: label }));

    expect(onStrokeWidthChange).toHaveBeenCalledWith(width);
  });

  it("marks only the active stroke width as pressed", () => {
    renderToolbar({ strokeWidth: 5 });

    expect(screen.getByRole("button", { name: "Thick stroke" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Thin stroke" })).toHaveAttribute("aria-pressed", "false");
  });

  it("disables undo and clear when canUndo is false", () => {
    renderToolbar({ canUndo: false });

    expect(screen.getByRole("button", { name: "Undo last mark" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear all marks" })).toBeDisabled();
  });

  it("disables redo when canRedo is false", () => {
    renderToolbar({ canRedo: false });

    expect(screen.getByRole("button", { name: "Redo last mark" })).toBeDisabled();
  });

  it("undo, redo and clear fire once enabled", () => {
    const { onUndo, onRedo, onClear } = renderToolbar({ canUndo: true, canRedo: true });

    fireEvent.click(screen.getByRole("button", { name: "Undo last mark" }));
    fireEvent.click(screen.getByRole("button", { name: "Redo last mark" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear all marks" }));

    expect(onUndo).toHaveBeenCalledOnce();
    expect(onRedo).toHaveBeenCalledOnce();
    expect(onClear).toHaveBeenCalledOnce();
  });
});
