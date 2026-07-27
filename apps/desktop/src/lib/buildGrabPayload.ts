import {
  BrowserGrabPayloadSchema,
  BrowserGrabScreenshotSchema,
  GRAB_BUDGET,
  type BrowserGrabPayload,
  type BrowserGrabScreenshot,
  type GrabIntent,
  type GrabPriority,
} from "@atelier/shared";
import type { GrabSelection } from "@/lib/usePreviewGrabMode";

export type GrabPageContext = {
  url: string;
  title: string;
};

// Assembles a GrabSelection + user-picked intent/priority/comment into the wire-format
// BrowserGrabPayload (#200) and validates it against BrowserGrabPayloadSchema before
// returning it — the single point where the confirmation sheet's payload is guaranteed
// safe to hand to Copy/Attach. Returns null on validation failure instead of throwing, so
// callers can simply disable those actions.
export function buildGrabPayload(
  selection: GrabSelection,
  pageContext: GrabPageContext,
  intent: GrabIntent,
  priority: GrabPriority,
  userComment: string,
  // Named rather than two more positional slots: `screenshotOverride` is the annotated
  // composite the grab sheet produces (already validated; null means "use whatever the
  // selection carries"), and `timestamp` only ever moves for tests, so no caller should have
  // to pass a filler value to reach the other.
  { timestamp = new Date().toISOString(), screenshotOverride = null }: { timestamp?: string; screenshotOverride?: BrowserGrabScreenshot | null } = {},
): BrowserGrabPayload | null {
  // An invalid/oversized screenshot degrades to no screenshot rather than failing the
  // whole payload — BrowserGrabPayloadSchema declares screenshot nullable specifically so
  // the rest of a well-formed capture isn't held hostage by one bad image.
  const screenshotResult = selection.screenshot ? BrowserGrabScreenshotSchema.safeParse(selection.screenshot) : null;
  const screenshot = screenshotOverride ?? (screenshotResult?.success ? screenshotResult.data : null);

  const candidate = {
    target: {
      selector: selection.selector,
      domPath: selection.domPath,
      classes: selection.classes,
      accessibility: selection.accessibility,
      computedStyles: selection.computedStyles,
      htmlSnippet: selection.htmlSnippet,
      textSnippet: selection.textSnippet,
      nearbyText: selection.nearbyText,
      reactComponentName: selection.reactComponentName,
      reactSourceFile: selection.reactSourceFile,
      rect: { x: selection.x, y: selection.y, width: selection.width, height: selection.height },
    },
    screenshot,
    pageContext: {
      url: pageContext.url.slice(0, GRAB_BUDGET.maxUrlLength),
      title: pageContext.title.slice(0, GRAB_BUDGET.maxTitleLength),
    },
    intent,
    priority,
    userComment,
    timestamp,
  };

  const result = BrowserGrabPayloadSchema.safeParse(candidate);
  return result.success ? result.data : null;
}
