import { describe, it, expect, afterEach } from "vitest";
import {
  PANEL_WIDTH_MIN,
  REVIEW_WIDTH_MIN,
  clampPanelWidth,
  getPanelWidthMax,
  getReviewEntryWidth,
  getReviewPanelMax,
  getReviewPanelWidth,
  readPanelReviewPreference,
  writePanelReviewPreference,
} from "./panelWidth";

function makeStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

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

  it("accepts an explicit window width", () => {
    expect(getPanelWidthMax(1600)).toBe(800);
  });
});

describe("clampPanelWidth", () => {
  it("clamps below the panel minimum", () => {
    expect(clampPanelWidth(100, 800)).toBe(PANEL_WIDTH_MIN);
  });

  it("clamps above the panel maximum", () => {
    expect(clampPanelWidth(900, 800)).toBe(800);
  });

  it("rounds fractional widths", () => {
    expect(clampPanelWidth(430.6, 800)).toBe(431);
  });
});

describe("getReviewPanelWidth", () => {
  it("uses half the window width when that clears the review minimum", () => {
    expect(getReviewPanelWidth(1600, 800)).toBe(800);
    expect(getReviewPanelWidth(1200, 600)).toBe(600);
  });

  it("keeps a sensible minimum when the window is wide enough for it", () => {
    expect(getReviewPanelWidth(900, 800)).toBe(REVIEW_WIDTH_MIN);
  });

  it("never exceeds the existing panel maximum", () => {
    expect(getReviewPanelWidth(800, 400)).toBe(400);
    expect(getReviewPanelWidth(980, 490)).toBe(490);
  });
});

describe("getReviewPanelMax", () => {
  it("leaves room for the sidebar and the pane area", () => {
    expect(getReviewPanelMax(1600, 320, false)).toBe(780);
    expect(getReviewPanelMax(1200, 320, false)).toBe(380);
  });

  it("uses the collapsed sidebar width once the rail collapses", () => {
    expect(getReviewPanelMax(1600, 320, true)).toBe(800);
    expect(getReviewPanelMax(800, 320, false)).toBe(252);
  });

  it("never drops below the panel minimum", () => {
    expect(getReviewPanelMax(600, 320, false)).toBe(PANEL_WIDTH_MIN);
  });
});

describe("getReviewEntryWidth", () => {
  it("widens to half the window, or to the width a review was last given", () => {
    expect(getReviewEntryWidth(430, null, 1600, 780)).toBe(780);
    expect(getReviewEntryWidth(430, 600, 1600, 780)).toBe(600);
  });

  it("never makes the panel smaller than it is", () => {
    expect(getReviewEntryWidth(430, null, 1100, 280)).toBe(430);
    expect(getReviewEntryWidth(700, 600, 1600, 780)).toBe(700);
  });
});

describe("panel review preference", () => {
  it("defaults to auto-entering review with no saved widths", () => {
    expect(readPanelReviewPreference("ws-1", null)).toEqual({
      autoEnter: true,
      reviewWidth: null,
      restoreWidth: null,
    });
  });

  it("round-trips a per-workspace preference", () => {
    const storage = makeStorage();
    writePanelReviewPreference("ws-1", { autoEnter: false, reviewWidth: 720, restoreWidth: 430 }, storage);
    expect(readPanelReviewPreference("ws-1", storage)).toEqual({
      autoEnter: false,
      reviewWidth: 720,
      restoreWidth: 430,
    });
    expect(readPanelReviewPreference("ws-2", storage).autoEnter).toBe(true);
  });

  it("merges partial writes and ignores malformed entries", () => {
    const storage = makeStorage();
    writePanelReviewPreference("ws-1", { reviewWidth: 720 }, storage);
    writePanelReviewPreference("ws-1", { autoEnter: false }, storage);
    expect(readPanelReviewPreference("ws-1", storage)).toMatchObject({
      autoEnter: false,
      reviewWidth: 720,
      restoreWidth: null,
    });

    storage.setItem("atelier.panelReview.v1", "not json");
    expect(readPanelReviewPreference("ws-1", storage).autoEnter).toBe(true);
  });

  it("does not throw when storage is unavailable", () => {
    expect(() => writePanelReviewPreference("ws-1", { autoEnter: false }, null)).not.toThrow();
  });
});
