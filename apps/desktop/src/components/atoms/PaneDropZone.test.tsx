import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { PaneDropZone } from "./PaneDropZone";

describe("PaneDropZone", () => {
  it("renders a top strip anchored to the top edge", () => {
    const { getByTestId } = render(<PaneDropZone zone="top" />);
    const el = getByTestId("pane-drop-zone");
    expect(el.className).toMatch(/top-0/);
    expect(el.className).toMatch(/h-1\/2/);
  });

  it("renders a bottom strip anchored to the bottom edge", () => {
    const { getByTestId } = render(<PaneDropZone zone="bottom" />);
    expect(getByTestId("pane-drop-zone").className).toMatch(/bottom-0/);
  });

  it("renders a left strip anchored to the left edge", () => {
    const { getByTestId } = render(<PaneDropZone zone="left" />);
    const el = getByTestId("pane-drop-zone");
    expect(el.className).toMatch(/left-0/);
    expect(el.className).toMatch(/w-1\/2/);
  });

  it("renders a right strip anchored to the right edge", () => {
    const { getByTestId } = render(<PaneDropZone zone="right" />);
    expect(getByTestId("pane-drop-zone").className).toMatch(/right-0/);
  });

  it("renders a full-pane fill for center (swap)", () => {
    const { getByTestId } = render(<PaneDropZone zone="center" />);
    const el = getByTestId("pane-drop-zone");
    expect(el.className).toMatch(/inset-0/);
  });
});
