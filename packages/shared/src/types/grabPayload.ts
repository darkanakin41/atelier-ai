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
  maxClassesCount: 50,
  maxClassNameLength: 100,
  maxComputedStyleValueLength: 200,
  maxUrlLength: 2000,
  maxTitleLength: 500,
  maxRoleLength: 100,
  maxAccessibleNameLength: 500,
  maxReactComponentNameLength: 200,
  maxReactSourceFileLength: 500,
} as const;

// Base64 encodes at ~4/3 the raw byte size; the *2 factor leaves headroom for
// the "data:image/png;base64," prefix without needing an exact computation.
const MAX_SCREENSHOT_DATA_URL_LENGTH = GRAB_BUDGET.maxScreenshotBytes * 2;

// Attribute names allowed to pass through capture untouched. Anything not on
// this list — or whose name/value looks like a secret — is dropped or
// redacted by sanitizeGrabAttributes.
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

// Word-boundary-anchored, case-insensitive patterns matched against
// attribute *names* to catch anything that looks like a credential/token
// field, even on attributes not otherwise on the safe allowlist (e.g.
// custom `data-*` attributes a site author added). Anchored so e.g. `author`
// doesn't false-positive on `auth`.
export const GRAB_SECRET_NAME_PATTERNS: readonly RegExp[] = Object.freeze([
  /\baccess[_-]?token\b/i,
  /\bapi[_-]?key\b/i,
  /\bauth(orization)?\b/i,
  /\bbearer\b/i,
  /\bclient[_-]?secret\b/i,
  /\bcredential\b/i,
  /\bcsrf(?:[_-]?token)?\b/i,
  /\bpassword\b/i,
  /\bprivate[_-]?key\b/i,
  /\bsecret\b/i,
  /\bsession[_-]?id\b/i,
  /\btoken\b/i,
]);

// Shape-based patterns matched against attribute/text *values* to catch
// actual secrets regardless of the surrounding attribute name — keyword
// matching on values alone is both too broad (redacts ordinary prose like
// `title="Reset your password"`) and too narrow (misses a bare JWT/AWS/
// Stripe key with no nearby keyword), so real secrets are caught by shape.
export const GRAB_SECRET_VALUE_PATTERNS: readonly RegExp[] = Object.freeze([
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, // JWT
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{16,}\b/, // Stripe-style secret/publishable key
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/, // GitHub token
  /\bgithub_pat_[A-Za-z0-9_]{20,}/, // GitHub fine-grained token
  /\bsk-(?:ant|proj)-[A-Za-z0-9_-]{16,}/, // Anthropic or OpenAI API key
  /\bxox[abeprs]-[A-Za-z0-9-]{10,}/, // Slack token
  /\bglpat-[A-Za-z0-9_-]{20,}/, // GitLab personal access token
  /\b[A-Za-z0-9+/]{40,}={0,2}\b/, // long base64 blob (session/opaque token)
  /\b[0-9a-f]{40,}\b/i, // long hex blob (session/opaque token)
]);

const REDACTED = "[redacted]";

function looksLikeSecretName(name: string): boolean {
  return GRAB_SECRET_NAME_PATTERNS.some((pattern) => pattern.test(name));
}

function looksLikeSecretValue(value: string): boolean {
  return GRAB_SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value));
}

// Filters a raw DOM attribute map down to the safe allowlist, redacting any
// attribute whose name looks like a credential field or whose value looks
// like an actual secret (JWT/AWS/Stripe/opaque-token shaped), regardless of
// whether the attribute name is otherwise allowlisted. Non-allowlisted
// attributes are dropped entirely (not just unredacted-but-omitted) unless
// they look secret, in which case they're kept but redacted so capture
// output still communicates "this attribute existed".
export function sanitizeGrabAttributes(attributes: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};

  for (const [name, value] of Object.entries(attributes)) {
    const isSafe = (GRAB_SAFE_ATTRIBUTE_NAMES as readonly string[]).includes(name);
    const isSecret = looksLikeSecretName(name) || looksLikeSecretValue(value);

    if (isSecret) {
      result[name] = REDACTED;
    } else if (isSafe) {
      result[name] = value;
    }
  }

  return result;
}

const URL_PASSWORD = /\b([a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@"'`<>]*:)[^\s/"'`<>]+@/gi;
const AUTHORIZATION = /\b(authorization["']?[ \t]*[:=][ \t]*["']?(?:bearer|basic|token)[ \t]+)[^\s"']+/gi;
const SECRET_ASSIGNMENT =
  /unexpected token\b|((?:password|passwd|passphrase|[_-]pwd|_pass(?!=\d+\b)|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?[ \t]*[:=][ \t]*)(?:(["'`])((?:\\.|(?!\2)[^\n\\])+)(?:\2|$)|([^\s"'`&;,]+))/gim;
// `password={value}`, `password=$VAR`, `token === x`, `password: z.string()` and `token=null` are code, not secrets.
const CODE_VALUE = /^(?:[{(<[=>]|\$[A-Z_{(]|[\w.]+\(|(?:true|false|null|undefined|none)$)/;

// `NAME=value` is how shells, logs and URLs write a secret. With a colon or spaces it is as often
// code or prose (`password: string`), so there the value must be quoted without spaces or hold a digit.
function redactAssignment(match: string, lead: string | undefined, quote: string | undefined, quoted: string, bare: string): string {
  if (lead === undefined) return match;
  const isTight = /\w=$/.test(lead);
  if (quote) return isTight || !/\s/.test(quoted) ? `${lead}${quote}${REDACTED}${quote}` : match;
  if (CODE_VALUE.test(bare)) return match;
  return isTight || (bare.length >= 6 && /\d/.test(bare)) ? `${lead}${REDACTED}` : match;
}

// Scrubs secret-shaped substrings (JWT/AWS/Stripe/opaque-token), passwords in
// URLs and values assigned to a secret-looking name out of free
// text — for #201/#202 to apply to htmlSnippet/textSnippet/nearbyText before
// they enter a BrowserGrabTarget, since those fields carry raw page content
// that sanitizeGrabAttributes (attribute-map-only) never sees.
export function redactSecretsInText(text: string): string {
  let result = text;
  for (const pattern of GRAB_SECRET_VALUE_PATTERNS) {
    result = result.replace(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`), REDACTED);
  }
  return result
    .replace(URL_PASSWORD, `$1${REDACTED}@`)
    .replace(AUTHORIZATION, `$1${REDACTED}`)
    .replace(SECRET_ASSIGNMENT, redactAssignment);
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
  role: z.string().max(GRAB_BUDGET.maxRoleLength).nullable(),
  accessibleName: z.string().max(GRAB_BUDGET.maxAccessibleNameLength).nullable(),
});
export type BrowserGrabAccessibility = z.infer<typeof BrowserGrabAccessibilitySchema>;

const computedStyleValue = z.string().max(GRAB_BUDGET.maxComputedStyleValueLength);

export const BrowserGrabComputedStylesSchema = z.object({
  display: computedStyleValue,
  position: computedStyleValue,
  width: computedStyleValue,
  height: computedStyleValue,
  margin: computedStyleValue,
  padding: computedStyleValue,
  color: computedStyleValue,
  backgroundColor: computedStyleValue,
  border: computedStyleValue,
  borderRadius: computedStyleValue,
  fontFamily: computedStyleValue,
  fontSize: computedStyleValue,
  fontWeight: computedStyleValue,
  lineHeight: computedStyleValue,
  textAlign: computedStyleValue,
  zIndex: computedStyleValue,
});
export type BrowserGrabComputedStyles = z.infer<typeof BrowserGrabComputedStylesSchema>;

export const BrowserGrabTargetSchema = z.object({
  selector: z.string().max(GRAB_BUDGET.maxSelectorLength),
  domPath: z.string().max(GRAB_BUDGET.maxDomPathLength),
  classes: z.array(z.string().max(GRAB_BUDGET.maxClassNameLength)).max(GRAB_BUDGET.maxClassesCount),
  accessibility: BrowserGrabAccessibilitySchema,
  computedStyles: BrowserGrabComputedStylesSchema,
  htmlSnippet: z.string().max(GRAB_BUDGET.maxHtmlSnippetLength),
  textSnippet: z.string().max(GRAB_BUDGET.maxTextSnippetLength),
  nearbyText: z.array(z.string().max(GRAB_BUDGET.maxNearbyTextEntryLength)).max(GRAB_BUDGET.maxNearbyTextEntries),
  reactComponentName: z.string().max(GRAB_BUDGET.maxReactComponentNameLength).nullable(),
  reactSourceFile: z.string().max(GRAB_BUDGET.maxReactSourceFileLength).nullable(),
  rect: BrowserGrabRectSchema,
});
export type BrowserGrabTarget = z.infer<typeof BrowserGrabTargetSchema>;

export const BrowserGrabScreenshotSchema = z.object({
  dataUrl: z
    .string()
    .max(MAX_SCREENSHOT_DATA_URL_LENGTH)
    .regex(/^data:image\/png;base64,/),
  byteSize: z.number().int().nonnegative().max(GRAB_BUDGET.maxScreenshotBytes),
  // Set only when the user drew markup over the crop, so the markdown handed to the agent can
  // say the image is annotated. Absent on every raw capture, which is why it is optional
  // rather than defaulted — a default would rewrite the shape of already-valid payloads.
  annotated: z.boolean().optional(),
});
export type BrowserGrabScreenshot = z.infer<typeof BrowserGrabScreenshotSchema>;

export const BrowserGrabPageContextSchema = z.object({
  url: z.string().max(GRAB_BUDGET.maxUrlLength),
  title: z.string().max(GRAB_BUDGET.maxTitleLength),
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
