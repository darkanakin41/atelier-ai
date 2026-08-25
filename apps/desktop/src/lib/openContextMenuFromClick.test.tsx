import { describe, it, expect, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { openContextMenuFromClick } from "@/lib/openContextMenuFromClick";

describe("openContextMenuFromClick", () => {
  it("dispatches a bubbling contextmenu event positioned at the clicked element", () => {
    const onContextMenu = vi.fn();
    const { getByRole } = render(
      // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
      <div onContextMenu={onContextMenu}>
        <button type="button" onClick={openContextMenuFromClick}>
          Open
        </button>
      </div>,
    );

    fireEvent.click(getByRole("button"));

    expect(onContextMenu).toHaveBeenCalledTimes(1);
    const event = onContextMenu.mock.calls[0][0];
    expect(typeof event.clientX).toBe("number");
    expect(typeof event.clientY).toBe("number");
  });

  it("does not throw when the element has no listeners", () => {
    const { getByRole } = render(<button type="button" onClick={openContextMenuFromClick}>Open</button>);
    expect(() => fireEvent.click(getByRole("button"))).not.toThrow();
  });
});
