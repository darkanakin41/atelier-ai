import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SortableHeader } from "./SortableHeader";

function renderHeader(props: Partial<Parameters<typeof SortableHeader>[0]> = {}) {
  const onClick = vi.fn();
  render(
    <table>
      <thead>
        <tr>
          <SortableHeader label="Cost" active={false} dir="asc" onClick={onClick} {...props} />
        </tr>
      </thead>
    </table>,
  );
  return { onClick };
}

describe("SortableHeader", () => {
  it("renders the label with no arrow when inactive", () => {
    renderHeader({ active: false });
    expect(screen.getByRole("button").textContent).toBe("Cost");
  });

  it("renders an ascending arrow when active and dir is asc", () => {
    renderHeader({ active: true, dir: "asc" });
    expect(screen.getByRole("button").textContent).toBe("Cost ▲");
  });

  it("renders a descending arrow when active and dir is desc", () => {
    renderHeader({ active: true, dir: "desc" });
    expect(screen.getByRole("button").textContent).toBe("Cost ▼");
  });

  it("calls onClick when the button is clicked", () => {
    const { onClick } = renderHeader();
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
