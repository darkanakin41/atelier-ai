import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { CommandPaletteOutputSkeletonItem } from "./CommandPaletteOutputSkeletonItem";

describe("CommandPaletteOutputSkeletonItem", () => {
  it("renders animated placeholder bars", () => {
    const { container } = render(<CommandPaletteOutputSkeletonItem />);
    expect(container.querySelectorAll(".animate-pulse").length).toBe(2);
  });

  it("renders the output-section icon", () => {
    const { container } = render(<CommandPaletteOutputSkeletonItem />);
    expect(container.querySelector(".lucide-file-search")).toBeInTheDocument();
  });
});
