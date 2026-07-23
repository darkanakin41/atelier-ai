import { z } from "zod";

// Budget caps for grab-mode capture (#201/#202). Keep payloads small enough
// to paste into a prompt without blowing context, while still carrying
// enough surrounding detail (nearby text, HTML snippet) to be useful.
export const GRAB_BUDGET = {
  maxSelectorLength: 500,
  maxDomPathLength: 500,
  maxTextSnippetLength: 2000,
  maxHtmlSnippetLength: 4000,
  maxNearbyTextEntries: 5,
  maxNearbyTextEntryLength: 200,
  maxScreenshotBytes: 2 * 1024 * 1024,
  maxUserCommentLength: 4000,
} as const;

// Attribute names allowed to pass through capture untouched. Anything not on
// this list — or whose name/value matches GRAB_SECRET_PATTERNS — is dropped
// or redacted by redactGrabAttributes.
export const GRAB_SAFE_ATTRIBUTE_NAMES = [
  "id",
  "class",
  "href",
  "src",
  "alt",
  "title",
  "role",
  "type",
  "name",
  "placeholder",
  "value",
  "for",
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "aria-hidden",
  "aria-expanded",
  "aria-selected",
  "aria-checked",
  "data-testid",
] as const;

// Case-insensitive patterns matched against both attribute names and values
// to catch anything that looks like a credential/token/secret, even on
// attributes not otherwise on the safe allowlist (e.g. custom `data-*`
// attributes a site author added).
export const GRAB_SECRET_PATTERNS: RegExp[] = [
  /access[_-]?token/i,
  /api[_-]?key/i,
  /auth(orization)?/i,
  /bearer/i,
  /client[_-]?secret/i,
  /credential/i,
  /csrf/i,
  /password/i,
  /private[_-]?key/i,
  /secret/i,
  /session[_-]?id/i,
  /token/i,
];

const REDACTED = "[redacted]";

function looksSecret(name: string, value: string): boolean {
  return GRAB_SECRET_PATTERNS.some((pattern) => pattern.test(name) || pattern.test(value));
}

// Filters a raw DOM attribute map down to the safe allowlist, redacting any
// value whose attribute name or value looks like a secret. Non-allowlisted
// attributes are dropped entirely (not just unredacted-but-omitted) unless
// they match a secret pattern, in which case they're kept but redacted so
// capture output still communicates "this attribute existed".
export function redactGrabAttributes(attributes: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};

  for (const [name, value] of Object.entries(attributes)) {
    const isSafe = (GRAB_SAFE_ATTRIBUTE_NAMES as readonly string[]).includes(name);
    const isSecret = looksSecret(name, value);

    if (isSecret) {
      result[name] = REDACTED;
    } else if (isSafe) {
      result[name] = value;
    }
  }

  return result;
}

export const GrabIntentSchema = z.enum(["fix", "change", "question", "approve"]);
export type GrabIntent = z.infer<typeof GrabIntentSchema>;

export const GrabPrioritySchema = z.enum(["blocking", "important", "suggestion"]);
export type GrabPriority = z.infer<typeof GrabPrioritySchema>;

export const BrowserGrabRectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
export type BrowserGrabRect = z.infer<typeof BrowserGrabRectSchema>;

export const BrowserGrabAccessibilitySchema = z.object({
  role: z.string().nullable(),
  accessibleName: z.string().nullable(),
});
export type BrowserGrabAccessibility = z.infer<typeof BrowserGrabAccessibilitySchema>;

export const BrowserGrabComputedStylesSchema = z.object({
  display: z.string(),
  position: z.string(),
  width: z.string(),
  height: z.string(),
  margin: z.string(),
  padding: z.string(),
  color: z.string(),
  backgroundColor: z.string(),
  border: z.string(),
  borderRadius: z.string(),
  fontFamily: z.string(),
  fontSize: z.string(),
  fontWeight: z.string(),
  lineHeight: z.string(),
  textAlign: z.string(),
  zIndex: z.string(),
});
export type BrowserGrabComputedStyles = z.infer<typeof BrowserGrabComputedStylesSchema>;

export const BrowserGrabTargetSchema = z.object({
  selector: z.string().max(GRAB_BUDGET.maxSelectorLength),
  domPath: z.string().max(GRAB_BUDGET.maxDomPathLength),
  classes: z.array(z.string()),
  accessibility: BrowserGrabAccessibilitySchema,
  computedStyles: BrowserGrabComputedStylesSchema,
  htmlSnippet: z.string().max(GRAB_BUDGET.maxHtmlSnippetLength),
  textSnippet: z.string().max(GRAB_BUDGET.maxTextSnippetLength),
  nearbyText: z.array(z.string().max(GRAB_BUDGET.maxNearbyTextEntryLength)).max(GRAB_BUDGET.maxNearbyTextEntries),
  reactComponentName: z.string().nullable(),
  reactSourceFile: z.string().nullable(),
  rect: BrowserGrabRectSchema,
});
export type BrowserGrabTarget = z.infer<typeof BrowserGrabTargetSchema>;

export const BrowserGrabScreenshotSchema = z.object({
  dataUrl: z.string().regex(/^data:image\/png;base64,/),
  byteSize: z.number().int().nonnegative().max(GRAB_BUDGET.maxScreenshotBytes),
});
export type BrowserGrabScreenshot = z.infer<typeof BrowserGrabScreenshotSchema>;

export const BrowserGrabPageContextSchema = z.object({
  url: z.string(),
  title: z.string(),
});
export type BrowserGrabPageContext = z.infer<typeof BrowserGrabPageContextSchema>;

export const BrowserGrabPayloadSchema = z.object({
  target: BrowserGrabTargetSchema,
  screenshot: BrowserGrabScreenshotSchema.nullable(),
  pageContext: BrowserGrabPageContextSchema,
  intent: GrabIntentSchema,
  priority: GrabPrioritySchema,
  userComment: z.string().max(GRAB_BUDGET.maxUserCommentLength),
  timestamp: z.string().datetime(),
});
export type BrowserGrabPayload = z.infer<typeof BrowserGrabPayloadSchema>;
