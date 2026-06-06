import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { ResizeHandle } from "./ResizeHandle";

afterEach(cleanup);

const overlayCount = (cursor: string) =>
  Array.from(document.body.children).filter(
    (el) => (el as HTMLElement).style?.cursor === cursor,
  ).length;

describe("ResizeHandle", () => {
  it("emits horizontal (clientX) deltas while dragging", () => {
    const onResize = vi.fn();
    const { getByRole } = render(<ResizeHandle onResize={onResize} />);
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
    const { getByRole } = render(<ResizeHandle onResize={onResize} orientation="vertical" />);
    const handle = getByRole("separator");
    expect(handle.getAttribute("aria-orientation")).toBe("horizontal");

    fireEvent.mouseDown(handle, { clientX: 50, clientY: 200 });
    fireEvent.mouseMove(window, { clientX: 999, clientY: 240 });
    expect(onResize).toHaveBeenLastCalledWith(40); // tracks clientY, ignores clientX
    fireEvent.mouseUp(window);
  });

  it("adds an overlay during drag and tears it down (with listeners) on mouseup", () => {
    const onResize = vi.fn();
    const { getByRole } = render(<ResizeHandle onResize={onResize} />);
    const handle = getByRole("separator");

    fireEvent.mouseDown(handle, { clientX: 0 });
    expect(overlayCount("col-resize")).toBe(1);

    fireEvent.mouseUp(window);
    expect(overlayCount("col-resize")).toBe(0);

    onResize.mockClear();
    fireEvent.mouseMove(window, { clientX: 500 });
    expect(onResize).not.toHaveBeenCalled(); // move listener removed on mouseup
  });
});
