import type { SessionAttention } from "./workspaceTypes";

/** `SessionAttention` minus the timestamp: approval only depends on the prompt
 * shape, so callers that don't carry `capturedAt` (the queue item) still fit. */
export type AttentionApprovalInput = Pick<
  SessionAttention,
  "tool" | "command" | "options" | "summary" | "detail"
> & {
  capturedAt?: number;
};

export type AttentionApproval =
  | { kind: "approve"; keystroke: string }
  | { kind: "deny"; keystroke: string };

const ALLOW_OPTION = /^(yes|allow|approve)\b/i;
const DENY_OPTION = /^(no|deny)\b/i;
const MAX_OPTIONS = 3;

/**
 * The one keystroke we would be willing to send for a captured prompt, if any.
 *
 * Only numbered allow/deny prompts are eligible: the watcher records option
 * text but not the raw screen, so we can't prove the options were numbered.
 * Short two-or-three option sets whose text is an unambiguous allow/deny pair
 * are the one shape where "1" is both safe and predictable. Everything else
 * (free-form asks, longer menus, unknown wording) returns `null` and the human
 * has to open the pane.
 *
 * Approve wins over deny when both are safe; the panel lists the allow option
 * first. A deny-first prompt is only handled when every other option is an
 * allow variant, so "1" still picks an unambiguous denial.
 */
export function attentionApproval(attention: AttentionApprovalInput): AttentionApproval | null {
  const options = attention.options.map((option) => option.trim());
  if (options.length < 2 || options.length > MAX_OPTIONS) return null;

  const [first, ...rest] = options;
  if (ALLOW_OPTION.test(first) && rest.some((option) => DENY_OPTION.test(option))) {
    return { kind: "approve", keystroke: "1\r" };
  }

  const denyIndex = options.findIndex((option) => DENY_OPTION.test(option));
  if (denyIndex === -1) return null;
  if (options.some((option, index) => index !== denyIndex && !ALLOW_OPTION.test(option))) return null;

  return { kind: "deny", keystroke: `${denyIndex + 1}\r` };
}
