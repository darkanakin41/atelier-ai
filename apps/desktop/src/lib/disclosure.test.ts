import { describe, it, expect } from "vitest";
import { ariaControlsWhenExpanded } from "./disclosure";

describe("ariaControlsWhenExpanded", () => {
  it("returns the panel id when expanded", () => {
    expect(ariaControlsWhenExpanded(false, "panel-1")).toBe("panel-1");
  });

  it("returns undefined when collapsed to avoid a dangling reference to the unmounted panel", () => {
    expect(ariaControlsWhenExpanded(true, "panel-1")).toBeUndefined();
  });

  it("returns undefined when expanded but no panelId is provided", () => {
    expect(ariaControlsWhenExpanded(false, undefined)).toBeUndefined();
  });
});
