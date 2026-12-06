import { describe, it, expect } from "vitest";
import {
  DEFAULT_UI_SCALE,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  applyUiScale,
  clampUiScale,
  uiScaleToRootFontSize,
} from "./uiScale";

describe("clampUiScale", () => {
  it("passes through values inside the range", () => {
    expect(clampUiScale(100)).toBe(100);
    expect(clampUiScale(MIN_UI_SCALE)).toBe(85);
    expect(clampUiScale(MAX_UI_SCALE)).toBe(150);
    expect(clampUiScale(112.5)).toBe(112.5);
  });

  it("clamps values outside the range", () => {
    expect(clampUiScale(50)).toBe(85);
    expect(clampUiScale(200)).toBe(150);
  });

  it("falls back to the default for non-finite values", () => {
    expect(clampUiScale(Number.NaN)).toBe(DEFAULT_UI_SCALE);
    expect(clampUiScale(Number.POSITIVE_INFINITY)).toBe(DEFAULT_UI_SCALE);
    expect(clampUiScale(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_UI_SCALE);
  });
});

describe("uiScaleToRootFontSize", () => {
  it("maps the default scale to the 16px root", () => {
    expect(uiScaleToRootFontSize(100)).toBe(16);
  });

  it("maps the endpoints to 13.6px and 24px", () => {
    expect(uiScaleToRootFontSize(85)).toBeCloseTo(13.6);
    expect(uiScaleToRootFontSize(150)).toBe(24);
  });

  it("clamps before converting", () => {
    expect(uiScaleToRootFontSize(10)).toBeCloseTo(13.6);
    expect(uiScaleToRootFontSize(500)).toBe(24);
  });
});

describe("applyUiScale", () => {
  it("sets the root font size in pixels", () => {
    const root = document.createElement("div");
    applyUiScale(125, root);
    expect(root.style.fontSize).toBe("20px");
  });

  it("falls back to the default when the stored value is corrupt", () => {
    const root = document.createElement("div");
    applyUiScale(Number.NaN, root);
    expect(root.style.fontSize).toBe("16px");
  });
});
