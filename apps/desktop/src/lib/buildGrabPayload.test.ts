import { describe, it, expect } from "vitest";
import { GRAB_BUDGET } from "@atelier/shared";
import { buildGrabPayload } from "./buildGrabPayload";
import type { GrabSelection } from "@/lib/usePreviewGrabMode";

const baseComputedStyles = {
  display: "flex",
  position: "static",
  width: "10px",
  height: "20px",
  margin: "0px",
  padding: "0px",
  color: "rgb(0,0,0)",
  backgroundColor: "rgb(255,255,255)",
  border: "0px",
  borderRadius: "0px",
  fontFamily: "sans-serif",
  fontSize: "14px",
  fontWeight: "400",
  lineHeight: "20px",
  textAlign: "left",
  zIndex: "auto",
};

function baseSelection(overrides: Partial<GrabSelection> = {}): GrabSelection {
  return {
    type: "select",
    pageTitle: "",
    selector: "div:nth-of-type(1)",
    domPath: "div:nth-of-type(1)",
    classes: ["foo", "bar"],
    accessibility: { role: "button", accessibleName: "Submit" },
    computedStyles: baseComputedStyles,
    htmlSnippet: "<div>hi</div>",
    textSnippet: "hi",
    nearbyText: ["before", "after"],
    reactComponentName: "MyButton",
    reactSourceFile: "src/Button.tsx:10",
    x: 1,
    y: 2,
    width: 3,
    height: 4,
    screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 },
    ...overrides,
  };
}

const pageContext = { url: "http://localhost:5173/page", title: "My Page" };
const timestamp = "2026-07-23T12:00:00.000Z";

describe("buildGrabPayload", () => {
  it("assembles a valid payload from a full selection", () => {
    const payload = buildGrabPayload(baseSelection(), pageContext, "fix", "blocking", "please fix this", { timestamp });

    expect(payload).not.toBeNull();
    expect(payload).toEqual({
      target: {
        selector: "div:nth-of-type(1)",
        domPath: "div:nth-of-type(1)",
        classes: ["foo", "bar"],
        accessibility: { role: "button", accessibleName: "Submit" },
        computedStyles: baseComputedStyles,
        htmlSnippet: "<div>hi</div>",
        textSnippet: "hi",
        nearbyText: ["before", "after"],
        reactComponentName: "MyButton",
        reactSourceFile: "src/Button.tsx:10",
        rect: { x: 1, y: 2, width: 3, height: 4 },
      },
      screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 },
      pageContext: { url: "http://localhost:5173/page", title: "My Page" },
      intent: "fix",
      priority: "blocking",
      userComment: "please fix this",
      timestamp,
    });
  });

  it("carries a null screenshot through unchanged", () => {
    const payload = buildGrabPayload(baseSelection({ screenshot: null }), pageContext, "change", "suggestion", "", { timestamp });
    expect(payload?.screenshot).toBeNull();
  });

  it("carries null reactComponentName/reactSourceFile through unchanged", () => {
    const payload = buildGrabPayload(
      baseSelection({ reactComponentName: null, reactSourceFile: null }),
      pageContext,
      "question",
      "important",
      "",
      { timestamp },
    );
    expect(payload?.target.reactComponentName).toBeNull();
    expect(payload?.target.reactSourceFile).toBeNull();
  });

  it("defaults timestamp to now when not provided", () => {
    const before = Date.now();
    const payload = buildGrabPayload(baseSelection(), pageContext, "approve", "important", "");
    const after = Date.now();
    expect(payload).not.toBeNull();
    const ts = new Date(payload!.timestamp).getTime();
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
  });

  it("truncates an over-long page url/title instead of failing validation", () => {
    const longUrl = "http://localhost/" + "a".repeat(GRAB_BUDGET.maxUrlLength + 100);
    const longTitle = "t".repeat(GRAB_BUDGET.maxTitleLength + 100);
    const payload = buildGrabPayload(baseSelection(), { url: longUrl, title: longTitle }, "fix", "blocking", "", { timestamp });

    expect(payload).not.toBeNull();
    expect(payload!.pageContext.url.length).toBe(GRAB_BUDGET.maxUrlLength);
    expect(payload!.pageContext.title.length).toBe(GRAB_BUDGET.maxTitleLength);
  });

  it("returns null when userComment exceeds the budget cap", () => {
    const payload = buildGrabPayload(
      baseSelection(),
      pageContext,
      "fix",
      "blocking",
      "x".repeat(GRAB_BUDGET.maxUserCommentLength + 1),
      { timestamp },
    );
    expect(payload).toBeNull();
  });

  it("returns null when the timestamp is not a valid ISO datetime", () => {
    const payload = buildGrabPayload(baseSelection(), pageContext, "fix", "blocking", "", { timestamp: "not-a-date" });
    expect(payload).toBeNull();
  });

  it("degrades an invalid screenshot to null instead of failing the whole payload", () => {
    const payload = buildGrabPayload(
      baseSelection({ screenshot: { dataUrl: "data:text/html,<script>alert(1)</script>", byteSize: 10 } }),
      pageContext,
      "fix",
      "blocking",
      "",
      { timestamp },
    );
    expect(payload).not.toBeNull();
    expect(payload!.screenshot).toBeNull();
  });

  it("degrades an oversized screenshot to null instead of failing the whole payload", () => {
    const payload = buildGrabPayload(
      baseSelection({ screenshot: { dataUrl: "data:image/png;base64,abc", byteSize: GRAB_BUDGET.maxScreenshotBytes + 1 } }),
      pageContext,
      "fix",
      "blocking",
      "",
      { timestamp },
    );
    expect(payload).not.toBeNull();
    expect(payload!.screenshot).toBeNull();
  });

  it("returns null when a target field exceeds its budget cap", () => {
    const payload = buildGrabPayload(
      baseSelection({ selector: "x".repeat(GRAB_BUDGET.maxSelectorLength + 1) }),
      pageContext,
      "fix",
      "blocking",
      "",
      { timestamp },
    );
    expect(payload).toBeNull();
  });

  describe("screenshotOverride", () => {
    const annotated = { dataUrl: "data:image/png;base64,marked", byteSize: 99, annotated: true };

    it("replaces the captured crop with the override", () => {
      const payload = buildGrabPayload(baseSelection(), pageContext, "fix", "blocking", "", { timestamp, screenshotOverride: annotated });
      expect(payload!.screenshot).toEqual(annotated);
    });

    it("carries the override even when the selection has no screenshot of its own", () => {
      const payload = buildGrabPayload(baseSelection({ screenshot: null }), pageContext, "fix", "blocking", "", { timestamp, screenshotOverride: annotated });
      expect(payload!.screenshot).toEqual(annotated);
    });

    it("falls back to the captured crop when no override is given", () => {
      const payload = buildGrabPayload(baseSelection(), pageContext, "fix", "blocking", "", { timestamp });
      expect(payload!.screenshot).toEqual({ dataUrl: "data:image/png;base64,abc123", byteSize: 42 });
    });
  });

  it("returns null when classes exceeds the count cap", () => {
    const payload = buildGrabPayload(
      baseSelection({ classes: Array.from({ length: GRAB_BUDGET.maxClassesCount + 1 }, (_, i) => `c${i}`) }),
      pageContext,
      "fix",
      "blocking",
      "",
      { timestamp },
    );
    expect(payload).toBeNull();
  });
});
