import { describe, it, expect } from "vitest";
import {
  GRAB_BUDGET,
  GRAB_SAFE_ATTRIBUTE_NAMES,
  redactGrabAttributes,
  GrabIntentSchema,
  GrabPrioritySchema,
  BrowserGrabRectSchema,
  BrowserGrabAccessibilitySchema,
  BrowserGrabComputedStylesSchema,
  BrowserGrabTargetSchema,
  BrowserGrabScreenshotSchema,
  BrowserGrabPageContextSchema,
  BrowserGrabPayloadSchema,
} from "./grabPayload";

const VALID_RECT = { x: 10, y: 20, width: 100, height: 50 };

const VALID_ACCESSIBILITY = { role: "button", accessibleName: "Submit" };

const VALID_COMPUTED_STYLES = {
  display: "block",
  position: "relative",
  width: "100px",
  height: "40px",
  margin: "0px",
  padding: "8px",
  color: "rgb(0, 0, 0)",
  backgroundColor: "rgb(255, 255, 255)",
  border: "1px solid black",
  borderRadius: "4px",
  fontFamily: "sans-serif",
  fontSize: "14px",
  fontWeight: "400",
  lineHeight: "20px",
  textAlign: "left",
  zIndex: "auto",
};

const VALID_TARGET = {
  selector: "#submit-button",
  domPath: "html > body > button",
  classes: ["btn", "btn-primary"],
  accessibility: VALID_ACCESSIBILITY,
  computedStyles: VALID_COMPUTED_STYLES,
  htmlSnippet: "<button id=\"submit-button\">Submit</button>",
  textSnippet: "Submit",
  nearbyText: ["Cancel", "Submit"],
  reactComponentName: "SubmitButton",
  reactSourceFile: "src/components/SubmitButton.tsx",
  rect: VALID_RECT,
};

const VALID_SCREENSHOT = {
  dataUrl: "data:image/png;base64,iVBORw0KGgo=",
  byteSize: 1024,
};

const VALID_PAGE_CONTEXT = { url: "https://example.com/page", title: "Example Page" };

const VALID_PAYLOAD = {
  target: VALID_TARGET,
  screenshot: VALID_SCREENSHOT,
  pageContext: VALID_PAGE_CONTEXT,
  intent: "fix",
  priority: "important",
  userComment: "This button is misaligned.",
  timestamp: "2024-01-01T00:00:00.000Z",
};

describe("redactGrabAttributes", () => {
  it("passes through safe attributes untouched", () => {
    expect(redactGrabAttributes({ class: "btn", id: "submit", href: "/x" })).toEqual({
      class: "btn",
      id: "submit",
      href: "/x",
    });
  });

  it("passes through every declared safe attribute name", () => {
    const input = Object.fromEntries(GRAB_SAFE_ATTRIBUTE_NAMES.map((name) => [name, "value"]));
    expect(redactGrabAttributes(input)).toEqual(input);
  });

  it("redacts an attribute whose name matches a secret pattern", () => {
    const result = redactGrabAttributes({ "data-api-key": "sk_live_xxx" });
    expect(result["data-api-key"]).toBe("[redacted]");
  });

  it("redacts a password attribute by name", () => {
    const result = redactGrabAttributes({ password: "hunter2" });
    expect(result.password).toBe("[redacted]");
    expect(result.password).not.toContain("hunter2");
  });

  it("redacts session_id, csrf, authorization, bearer, secret, client_secret by name", () => {
    const input = {
      session_id: "abc123",
      csrf_token: "def456",
      authorization: "xyz",
      bearer: "tok",
      secret: "shh",
      client_secret: "cs",
    };
    const result = redactGrabAttributes(input);
    for (const name of Object.keys(input)) {
      expect(result[name]).toBe("[redacted]");
    }
  });

  it("redacts a value that looks like a secret even on a safe/allowlisted-looking attribute name", () => {
    const result = redactGrabAttributes({ value: "Bearer abc.def.ghi" });
    expect(result.value).toBe("[redacted]");
  });

  it("drops attributes that are neither safe nor secret-looking", () => {
    const result = redactGrabAttributes({ "data-random": "whatever", onclick: "doStuff()" });
    expect(result).toEqual({});
  });

  it("returns an empty object for an empty input map", () => {
    expect(redactGrabAttributes({})).toEqual({});
  });

  it("handles a mix of safe, secret, and dropped attributes together", () => {
    const result = redactGrabAttributes({
      class: "btn",
      "data-api-key": "sk_live_xxx",
      "data-random": "noise",
    });
    expect(result).toEqual({ class: "btn", "data-api-key": "[redacted]" });
  });
});

describe("GRAB_BUDGET", () => {
  it("defines positive caps for every budget", () => {
    for (const value of Object.values(GRAB_BUDGET)) {
      expect(value).toBeGreaterThan(0);
    }
  });
});

describe("GrabIntentSchema", () => {
  it.each(["fix", "change", "question", "approve"])("accepts %s", (intent) => {
    expect(() => GrabIntentSchema.parse(intent)).not.toThrow();
  });

  it("rejects an unknown intent", () => {
    expect(() => GrabIntentSchema.parse("bogus")).toThrow();
  });
});

describe("GrabPrioritySchema", () => {
  it.each(["blocking", "important", "suggestion"])("accepts %s", (priority) => {
    expect(() => GrabPrioritySchema.parse(priority)).not.toThrow();
  });

  it("rejects an unknown priority", () => {
    expect(() => GrabPrioritySchema.parse("bogus")).toThrow();
  });
});

describe("BrowserGrabRectSchema", () => {
  it("accepts a valid rect", () => {
    expect(() => BrowserGrabRectSchema.parse(VALID_RECT)).not.toThrow();
  });

  it("rejects a non-numeric field", () => {
    expect(() => BrowserGrabRectSchema.parse({ ...VALID_RECT, x: "10" })).toThrow();
  });

  it("rejects a missing field", () => {
    const { width, ...rest } = VALID_RECT;
    expect(() => BrowserGrabRectSchema.parse(rest)).toThrow();
  });
});

describe("BrowserGrabAccessibilitySchema", () => {
  it("accepts a valid accessibility payload", () => {
    expect(() => BrowserGrabAccessibilitySchema.parse(VALID_ACCESSIBILITY)).not.toThrow();
  });

  it("accepts null role and accessibleName", () => {
    expect(() =>
      BrowserGrabAccessibilitySchema.parse({ role: null, accessibleName: null }),
    ).not.toThrow();
  });

  it("rejects a missing accessibleName (required, nullable not optional)", () => {
    const { accessibleName, ...rest } = VALID_ACCESSIBILITY;
    expect(() => BrowserGrabAccessibilitySchema.parse(rest)).toThrow();
  });
});

describe("BrowserGrabComputedStylesSchema", () => {
  it("accepts a valid computed styles payload", () => {
    expect(() => BrowserGrabComputedStylesSchema.parse(VALID_COMPUTED_STYLES)).not.toThrow();
  });

  it("rejects a missing property", () => {
    const { fontSize, ...rest } = VALID_COMPUTED_STYLES;
    expect(() => BrowserGrabComputedStylesSchema.parse(rest)).toThrow();
  });

  it("rejects a non-string property", () => {
    expect(() => BrowserGrabComputedStylesSchema.parse({ ...VALID_COMPUTED_STYLES, zIndex: 5 })).toThrow();
  });
});

describe("BrowserGrabTargetSchema", () => {
  it("accepts a valid target", () => {
    expect(() => BrowserGrabTargetSchema.parse(VALID_TARGET)).not.toThrow();
  });

  it("accepts null reactComponentName/reactSourceFile", () => {
    expect(() =>
      BrowserGrabTargetSchema.parse({ ...VALID_TARGET, reactComponentName: null, reactSourceFile: null }),
    ).not.toThrow();
  });

  it("rejects a selector over the budget cap", () => {
    expect(() =>
      BrowserGrabTargetSchema.parse({ ...VALID_TARGET, selector: "x".repeat(GRAB_BUDGET.maxSelectorLength + 1) }),
    ).toThrow();
  });

  it("rejects an htmlSnippet over the budget cap", () => {
    expect(() =>
      BrowserGrabTargetSchema.parse({
        ...VALID_TARGET,
        htmlSnippet: "x".repeat(GRAB_BUDGET.maxHtmlSnippetLength + 1),
      }),
    ).toThrow();
  });

  it("rejects a textSnippet over the budget cap", () => {
    expect(() =>
      BrowserGrabTargetSchema.parse({
        ...VALID_TARGET,
        textSnippet: "x".repeat(GRAB_BUDGET.maxTextSnippetLength + 1),
      }),
    ).toThrow();
  });

  it("rejects a domPath over the budget cap", () => {
    expect(() =>
      BrowserGrabTargetSchema.parse({ ...VALID_TARGET, domPath: "x".repeat(GRAB_BUDGET.maxDomPathLength + 1) }),
    ).toThrow();
  });

  it("rejects more nearbyText entries than the budget cap", () => {
    expect(() =>
      BrowserGrabTargetSchema.parse({
        ...VALID_TARGET,
        nearbyText: Array.from({ length: GRAB_BUDGET.maxNearbyTextEntries + 1 }, (_, i) => `entry ${i}`),
      }),
    ).toThrow();
  });

  it("rejects a nearbyText entry over the per-entry length cap", () => {
    expect(() =>
      BrowserGrabTargetSchema.parse({
        ...VALID_TARGET,
        nearbyText: ["x".repeat(GRAB_BUDGET.maxNearbyTextEntryLength + 1)],
      }),
    ).toThrow();
  });

  it("rejects an invalid nested rect", () => {
    expect(() => BrowserGrabTargetSchema.parse({ ...VALID_TARGET, rect: { x: 0 } })).toThrow();
  });
});

describe("BrowserGrabScreenshotSchema", () => {
  it("accepts a valid screenshot", () => {
    expect(() => BrowserGrabScreenshotSchema.parse(VALID_SCREENSHOT)).not.toThrow();
  });

  it("rejects a non data:image/png dataUrl", () => {
    expect(() =>
      BrowserGrabScreenshotSchema.parse({ ...VALID_SCREENSHOT, dataUrl: "data:image/jpeg;base64,abc" }),
    ).toThrow();
  });

  it("rejects a byteSize over the budget cap", () => {
    expect(() =>
      BrowserGrabScreenshotSchema.parse({ ...VALID_SCREENSHOT, byteSize: GRAB_BUDGET.maxScreenshotBytes + 1 }),
    ).toThrow();
  });

  it("rejects a negative byteSize", () => {
    expect(() => BrowserGrabScreenshotSchema.parse({ ...VALID_SCREENSHOT, byteSize: -1 })).toThrow();
  });

  it("rejects a float byteSize", () => {
    expect(() => BrowserGrabScreenshotSchema.parse({ ...VALID_SCREENSHOT, byteSize: 1.5 })).toThrow();
  });
});

describe("BrowserGrabPageContextSchema", () => {
  it("accepts a valid page context", () => {
    expect(() => BrowserGrabPageContextSchema.parse(VALID_PAGE_CONTEXT)).not.toThrow();
  });

  it("rejects a missing title", () => {
    const { title, ...rest } = VALID_PAGE_CONTEXT;
    expect(() => BrowserGrabPageContextSchema.parse(rest)).toThrow();
  });
});

describe("BrowserGrabPayloadSchema", () => {
  it("accepts a valid payload", () => {
    expect(() => BrowserGrabPayloadSchema.parse(VALID_PAYLOAD)).not.toThrow();
  });

  it("accepts a null screenshot", () => {
    expect(() => BrowserGrabPayloadSchema.parse({ ...VALID_PAYLOAD, screenshot: null })).not.toThrow();
  });

  it("rejects an invalid intent", () => {
    expect(() => BrowserGrabPayloadSchema.parse({ ...VALID_PAYLOAD, intent: "bogus" })).toThrow();
  });

  it("rejects an invalid priority", () => {
    expect(() => BrowserGrabPayloadSchema.parse({ ...VALID_PAYLOAD, priority: "bogus" })).toThrow();
  });

  it("rejects a userComment over the budget cap", () => {
    expect(() =>
      BrowserGrabPayloadSchema.parse({ ...VALID_PAYLOAD, userComment: "x".repeat(GRAB_BUDGET.maxUserCommentLength + 1) }),
    ).toThrow();
  });

  it("rejects an invalid timestamp", () => {
    expect(() => BrowserGrabPayloadSchema.parse({ ...VALID_PAYLOAD, timestamp: "not-a-date" })).toThrow();
  });

  it("rejects a missing target", () => {
    const { target, ...rest } = VALID_PAYLOAD;
    expect(() => BrowserGrabPayloadSchema.parse(rest)).toThrow();
  });
});
