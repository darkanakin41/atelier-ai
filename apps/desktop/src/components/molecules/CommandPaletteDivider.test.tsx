import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { CommandPaletteDivider } from "./CommandPaletteDivider";

describe("CommandPaletteDivider", () => {
  it("renders as presentation so it is not exposed as an invalid listbox child", () => {
    const { container } = render(<CommandPaletteDivider />);
    const li = container.querySelector("li");
    expect(li).toHaveAttribute("role", "presentation");
  });
});
