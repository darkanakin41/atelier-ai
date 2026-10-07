import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { ResizeHandle } from "./ResizeHandle";

afterEach(cleanup);

const overlayCount = (cursor: string) =>
  Array.from(document.body.children).filter(
    (el) => (el as HTMLElement).style?.cursor === cursor,
  ).length;

describe("ResizeHandle", () => {
  it("is a separator named by its label", () => {
    const { getByRole } = render(<ResizeHandle label="Resize sidebar" onResize={vi.fn()} />);
    expect(getByRole("separator", { name: "Resize sidebar" })).toBeInTheDocument();
  });

  it("emits horizontal (clientX) deltas while dragging", () => {
    const onResize = vi.fn();
    const { getByRole } = render(<ResizeHandle label="Resize sidebar" onResize={onResize} value={200} min={140} max={400} />);
    const handle = getByRole("separator");
    expect(handle.getAttribute("aria-orientation")).toBe("vertical");

    fireEvent.mouseDown(handle, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 130, clientY: 999 });
    expect(onResize).toHaveBeenLastCalledWith(30); // tracks clientX, ignores clientY
    fireEvent.mouseMove(window, { clientX: 120 });
    expect(onResize).toHaveBeenLastCalledWith(-10);
    fireEvent.mouseUp(window);
  });

  it("emits vertical (clientY) deltas when orientation=vertical", () => {
    const onResize = vi.fn();
    const { getByRole } = render(
      <ResizeHandle label="Resize sidebar" onResize={onResize} orientation="vertical" value={200} min={140} max={400} />,
    );
    const handle = getByRole("separator");
    expect(handle.getAttribute("aria-orientation")).toBe("horizontal");

    fireEvent.mouseDown(handle, { clientX: 50, clientY: 200 });
    fireEvent.mouseMove(window, { clientX: 999, clientY: 240 });
    expect(onResize).toHaveBeenLastCalledWith(40); // tracks clientY, ignores clientX
    fireEvent.mouseUp(window);
  });

  // Regression: the handle sits in a wrapper that centers it on the gap
  // (PaneTreeView), which only works if the handle stretches to fill the
  // wrapper's cross axis itself — a centered flex item no longer stretches.
  // Without an explicit full-cross-axis class, the handle collapses to zero
  // length on that axis and becomes unhittable.
  it("fills its own cross axis so it doesn't collapse in a centered wrapper", () => {
    const { getByRole, rerender } = render(<ResizeHandle label="Resize sidebar" onResize={vi.fn()} />);
    expect(getByRole("separator").className).toContain("h-full");

    rerender(<ResizeHandle label="Resize sidebar" onResize={vi.fn()} orientation="vertical" />);
    expect(getByRole("separator").className).toContain("w-full");
  });

  it("adds an overlay during drag and tears it down (with listeners) on mouseup", () => {
    const onResize = vi.fn();
    const { getByRole } = render(<ResizeHandle label="Resize sidebar" onResize={onResize} value={200} min={140} max={400} />);
    const handle = getByRole("separator");

    fireEvent.mouseDown(handle, { clientX: 0 });
    expect(overlayCount("col-resize")).toBe(1);

    fireEvent.mouseUp(window);
    expect(overlayCount("col-resize")).toBe(0);

    onResize.mockClear();
    fireEvent.mouseMove(window, { clientX: 500 });
    expect(onResize).not.toHaveBeenCalled(); // move listener removed on mouseup
  });

  it("is focusable and exposes aria-value* for the current bounds", () => {
    const onResize = vi.fn();
    const { getByRole } = render(<ResizeHandle label="Resize sidebar" onResize={onResize} value={250} min={140} max={400} />);
    const handle = getByRole("separator");

    expect(handle.getAttribute("tabindex")).toBe("0");
    expect(handle.getAttribute("aria-valuenow")).toBe("250");
    expect(handle.getAttribute("aria-valuemin")).toBe("140");
    expect(handle.getAttribute("aria-valuemax")).toBe("400");
  });

  it("is not a tab stop when value/min/max aren't provided", () => {
    const onResize = vi.fn();
    const { getByRole } = render(<ResizeHandle label="Resize sidebar" onResize={onResize} />);
    const handle = getByRole("separator");

    expect(handle).not.toHaveAttribute("tabindex");
    expect(handle).not.toHaveAttribute("aria-valuenow");

    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(onResize).not.toHaveBeenCalled();
  });

  it("steps the size by +/-16px on ArrowRight/ArrowLeft and prevents default", () => {
    const onResize = vi.fn();
    const { getByRole } = render(<ResizeHandle label="Resize sidebar" onResize={onResize} value={200} min={140} max={400} />);
    const handle = getByRole("separator");

    expect(fireEvent.keyDown(handle, { key: "ArrowRight" })).toBe(false); // false = preventDefault() was called
    expect(onResize).toHaveBeenLastCalledWith(16);

    expect(fireEvent.keyDown(handle, { key: "ArrowLeft" })).toBe(false);
    expect(onResize).toHaveBeenLastCalledWith(-16);
  });

  it("steps with ArrowUp/ArrowDown instead when orientation=vertical", () => {
    const onResize = vi.fn();
    const { getByRole } = render(
      <ResizeHandle label="Resize sidebar" onResize={onResize} orientation="vertical" value={200} min={140} max={400} />,
    );
    const handle = getByRole("separator");

    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(onResize).toHaveBeenLastCalledWith(16);

    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(onResize).toHaveBeenLastCalledWith(-16);

    onResize.mockClear();
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(onResize).not.toHaveBeenCalled(); // wrong axis for a vertical handle
  });

  it("ignores other keys", () => {
    const onResize = vi.fn();
    const { getByRole } = render(<ResizeHandle label="Resize sidebar" onResize={onResize} value={200} min={140} max={400} />);
    const handle = getByRole("separator");

    fireEvent.keyDown(handle, { key: "Enter" });
    expect(onResize).not.toHaveBeenCalled();
  });
});
