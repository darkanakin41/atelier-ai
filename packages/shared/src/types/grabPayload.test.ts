import { describe, it, expect } from "vitest";
import {
  GRAB_BUDGET,
  GRAB_SAFE_ATTRIBUTE_NAMES,
  sanitizeGrabAttributes,
  redactSecretsInText,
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

describe("sanitizeGrabAttributes", () => {
  it("passes through safe attributes untouched", () => {
    expect(sanitizeGrabAttributes({ class: "btn", id: "submit", href: "/x" })).toEqual({
      class: "btn",
      id: "submit",
      href: "/x",
    });
  });

  it("passes through every declared safe attribute name", () => {
    const input = Object.fromEntries(GRAB_SAFE_ATTRIBUTE_NAMES.map((name) => [name, "value"]));
    expect(sanitizeGrabAttributes(input)).toEqual(input);
  });

  it("redacts an attribute whose name matches a secret pattern", () => {
    const result = sanitizeGrabAttributes({ "data-api-key": "sk_live_xxx" });
    expect(result["data-api-key"]).toBe("[redacted]");
  });

  it("redacts a password attribute by name", () => {
    const result = sanitizeGrabAttributes({ password: "hunter2" });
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
    const result = sanitizeGrabAttributes(input);
    for (const name of Object.keys(input)) {
      expect(result[name]).toBe("[redacted]");
    }
  });

  it("does not false-positive on a name/value that merely contains a keyword substring", () => {
    // "author" contains "auth"; ordinary prose contains "password"/"token" as words
    // in a sentence, not as a credential. Name-pattern matching is word-boundary
    // anchored and value matching is shape-based, so neither should fire here.
    const result = sanitizeGrabAttributes({
      "data-author": "Jane Doe",
      title: "Reset your password",
      href: "/auth/login",
    });
    expect(result).toEqual({ title: "Reset your password", href: "/auth/login" });
  });

  it("redacts a value that looks like a real secret even on a safe/allowlisted attribute name", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const result = sanitizeGrabAttributes({ value: jwt });
    expect(result.value).toBe("[redacted]");
  });

  it("redacts an AWS access key id value", () => {
    const result = sanitizeGrabAttributes({ value: "AKIAIOSFODNN7EXAMPLE" });
    expect(result.value).toBe("[redacted]");
  });

  it("redacts a Stripe-style secret key value", () => {
    const result = sanitizeGrabAttributes({ value: "sk_live_4eC39HqLyjWDarjtT1zdp7dc" });
    expect(result.value).toBe("[redacted]");
  });

  it("drops attributes that are neither safe nor secret-looking", () => {
    const result = sanitizeGrabAttributes({ "data-random": "whatever", onclick: "doStuff()" });
    expect(result).toEqual({});
  });

  it("returns an empty object for an empty input map", () => {
    expect(sanitizeGrabAttributes({})).toEqual({});
  });

  it("handles a mix of safe, secret, and dropped attributes together", () => {
    const result = sanitizeGrabAttributes({
      class: "btn",
      "data-api-key": "sk_live_xxx",
      "data-random": "noise",
    });
    expect(result).toEqual({ class: "btn", "data-api-key": "[redacted]" });
  });
});

describe("redactSecretsInText", () => {
  it("leaves ordinary text untouched", () => {
    expect(redactSecretsInText("Click the Submit button to continue.")).toBe(
      "Click the Submit button to continue.",
    );
  });

  it("redacts a JWT embedded in surrounding text", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const result = redactSecretsInText(`<input type="hidden" name="csrf" value="${jwt}">`);
    expect(result).not.toContain(jwt);
    expect(result).toContain("[redacted]");
  });

  it("redacts multiple secret-shaped substrings in the same text", () => {
    const result = redactSecretsInText("key=AKIAIOSFODNN7EXAMPLE token=sk_live_4eC39HqLyjWDarjtT1zdp7dc");
    expect(result).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(result).not.toContain("sk_live_4eC39HqLyjWDarjtT1zdp7dc");
  });

  it("returns an empty string for empty input", () => {
    expect(redactSecretsInText("")).toBe("");
  });

  it.each([
    ["postgres://app:hunter2@db:5432/x", "postgres://app:[redacted]@db:5432/x"],
    ["redis://:p@ss@cache/0", "redis://:[redacted]@cache/0"],
    ["password=hunter2 user=bob", "password=[redacted] user=bob"],
    ["DB_PASSWORD=correcthorse", "DB_PASSWORD=[redacted]"],
    ['API_KEY="two words"', 'API_KEY="[redacted]"'],
    ["clientSecret: 'abcdef'", "clientSecret: '[redacted]'"],
    ['{"accessToken": "abcdef"}', '{"accessToken": "[redacted]"}'],
    ["password: hunter2", "password: [redacted]"],
    ["password = hunter2", "password = [redacted]"],
    ["https://x.dev/cb?token=abcdef&state=1", "https://x.dev/cb?token=[redacted]&state=1"],
    ["Authorization: Bearer abc.def", "Authorization: Bearer [redacted]"],
    [`github_pat_${"a1".repeat(20)}`, "[redacted]"],
    [`sk-ant-api03-${"aB-_".repeat(6)}`, "[redacted]"],
    [`sk-proj-${"aB-_".repeat(6)}`, "[redacted]"],
    [`ghs_${"a1".repeat(18)} gho_${"b2".repeat(18)}`, "[redacted] [redacted]"],
    ["DB_PASS=hunter2", "DB_PASS=[redacted]"],
    ["Unexpected token: DB_PASSWORD=hunter2", "Unexpected token: DB_PASSWORD=[redacted]"],
    [`Unexpected token: ' near password="hunter2"`, `Unexpected token: ' near password="[redacted]"`],
    ["xoxb-1234567890-abcdefghij", "[redacted]"],
    [`glpat-${"a".repeat(20)}`, "[redacted]"],
  ])("redacts %s", (text, expected) => {
    expect(redactSecretsInText(text)).toBe(expected);
  });

  it.each([
    "const token = req.headers.token;",
    "function login(user: string, password: string): Promise<Token>",
    "password: z.string().min(8),",
    "const password = await readPassword();",
    "token=getToken(request)",
    "<Field password={value} token={token} />",
    "if (password === other) return;",
    "token => token.kind",
    "max_tokens=4096 tokens: 12",
    "SyntaxError: Unexpected token: }",
    "Unexpected token: 'foo'",
    "tests_pass=12 tests_fail=0",
    "password=$DB_PASSWORD token=${TOKEN}",
    "password: \"Enter your password\"",
    "PWD=/home/user/project",
    "GET http://localhost:3000/@vite/client",
    "git@github.com:org/repo.git and https://me@example.com/x",
    "  ✓ resets the password (3 tests | 1 failed) 12ms",
    "sk-antenna and task-ant-hill and xoxo-hugs",
    "hidePassword=true token=null",
  ])("leaves %s", (text) => {
    expect(redactSecretsInText(text)).toBe(text);
  });

  it("stays fast on a long line", () => {
    const started = performance.now();
    redactSecretsInText("a.password".repeat(100_000));
    redactSecretsInText("a://".repeat(100_000));
    expect(performance.now() - started).toBeLessThan(2_000);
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

  it("rejects a missing role", () => {
    const { role, ...rest } = VALID_ACCESSIBILITY;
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

  it("rejects an invalid nested accessibility", () => {
    expect(() =>
      BrowserGrabTargetSchema.parse({ ...VALID_TARGET, accessibility: { role: "button" } }),
    ).toThrow();
  });

  it("rejects an invalid nested computedStyles", () => {
    expect(() =>
      BrowserGrabTargetSchema.parse({ ...VALID_TARGET, computedStyles: { display: "block" } }),
    ).toThrow();
  });

  it("rejects a non-string classes entry", () => {
    expect(() => BrowserGrabTargetSchema.parse({ ...VALID_TARGET, classes: [1] })).toThrow();
  });

  it("rejects a classes array over the count cap", () => {
    expect(() =>
      BrowserGrabTargetSchema.parse({
        ...VALID_TARGET,
        classes: Array.from({ length: GRAB_BUDGET.maxClassesCount + 1 }, (_, i) => `c${i}`),
      }),
    ).toThrow();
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

  it("leaves annotated absent when it is not supplied", () => {
    expect(BrowserGrabScreenshotSchema.parse(VALID_SCREENSHOT)).not.toHaveProperty("annotated");
  });

  it("accepts an annotated flag", () => {
    expect(BrowserGrabScreenshotSchema.parse({ ...VALID_SCREENSHOT, annotated: true }).annotated).toBe(true);
  });

  it("rejects a non-boolean annotated flag", () => {
    expect(() => BrowserGrabScreenshotSchema.parse({ ...VALID_SCREENSHOT, annotated: "yes" })).toThrow();
  });

  it("rejects a dataUrl far longer than the byte-size budget could account for", () => {
    const oversized = "data:image/png;base64," + "A".repeat(GRAB_BUDGET.maxScreenshotBytes * 3);
    expect(() =>
      BrowserGrabScreenshotSchema.parse({ dataUrl: oversized, byteSize: 1024 }),
    ).toThrow();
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

  it("rejects a missing url", () => {
    const { url, ...rest } = VALID_PAGE_CONTEXT;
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

  it("rejects an invalid nested pageContext", () => {
    expect(() =>
      BrowserGrabPayloadSchema.parse({ ...VALID_PAYLOAD, pageContext: { url: "https://example.com" } }),
    ).toThrow();
  });

  it("rejects an invalid nested screenshot", () => {
    expect(() =>
      BrowserGrabPayloadSchema.parse({ ...VALID_PAYLOAD, screenshot: { dataUrl: "not-a-data-url" } }),
    ).toThrow();
  });
});
