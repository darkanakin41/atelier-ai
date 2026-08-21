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
  it("renders the label with no icon when inactive", () => {
    renderHeader({ active: false });
    expect(screen.getByRole("button").textContent).toBe("Cost");
    expect(screen.getByRole("columnheader")).toHaveAttribute("aria-sort", "none");
  });

  it("sets aria-sort=ascending and shows the up chevron when active and dir is asc", () => {
    renderHeader({ active: true, dir: "asc" });
    expect(screen.getByRole("columnheader")).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getByRole("button").querySelector(".lucide-chevron-up")).not.toBeNull();
  });

  it("sets aria-sort=descending and shows the down chevron when active and dir is desc", () => {
    renderHeader({ active: true, dir: "desc" });
    expect(screen.getByRole("columnheader")).toHaveAttribute("aria-sort", "descending");
    expect(screen.getByRole("button").querySelector(".lucide-chevron-down")).not.toBeNull();
  });

  it("calls onClick when the button is clicked", () => {
    const { onClick } = renderHeader();
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("left-aligns the header by default", () => {
    renderHeader();
    expect(screen.getByRole("columnheader").className).toContain("text-left");
  });

  it("right-aligns the header when align is right", () => {
    renderHeader({ align: "right" });
    expect(screen.getByRole("columnheader").className).toContain("text-right");
    expect(screen.getByRole("button").className).toContain("flex-row-reverse");
  });
});
