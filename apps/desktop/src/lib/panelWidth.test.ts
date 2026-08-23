import { describe, it, expect, afterEach } from "vitest";
import { getPanelWidthMax } from "./panelWidth";

describe("getPanelWidthMax", () => {
  const originalInnerWidth = window.innerWidth;

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { value: originalInnerWidth, configurable: true });
  });

  it("returns half the window width", () => {
    Object.defineProperty(window, "innerWidth", { value: 1000, configurable: true });
    expect(getPanelWidthMax()).toBe(500);
  });

  it("floors an odd half", () => {
    Object.defineProperty(window, "innerWidth", { value: 999, configurable: true });
    expect(getPanelWidthMax()).toBe(499);
  });
});
