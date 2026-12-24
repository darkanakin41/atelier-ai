import type { SessionAttention } from "./workspaceTypes";

export type AttentionAnswer = {
  kind: "allow" | "deny";
  label: string;
  keystroke: string;
};

const ALLOW_OPTION = /^(?:yes|allow|always allow|approve)\b/i;
const DENY_OPTION = /^(?:no|deny)\b/i;
const MAX_OPTIONS = 3;

export const PROMPT_NOT_READ = "Atelier did not read all of this prompt. Open the pane to read and answer it.";

/** How long a prompt shows before one key or click can answer it, so that a press
 * meant for the prompt before it does not. */
const PROMPT_READ_DELAY_MS = 500;

/** `shownAt`: the `performance.now()` at which the prompt appeared. */
export function hasTimeToRead(shownAt: number): boolean {
  return performance.now() - shownAt >= PROMPT_READ_DELAY_MS;
}

/** What picks option `index` (from 0) in a numbered prompt. */
export function optionKeystroke(index: number): string {
  return `${index + 1}\r`;
}

/**
 * The agent's own options as answers we are willing to send, in its order.
 *
 * Empty unless the whole prompt was read and every option is plainly an allow or
 * a deny, with at least one of each. Everything else (free-form asks, longer
 * menus, unknown wording) returns nothing and the human has to open the pane.
 */
export function attentionAnswers({ options, complete }: Pick<SessionAttention, "options" | "complete">): AttentionAnswer[] {
  if (!complete || options.length > MAX_OPTIONS) return [];
  const answers = options.flatMap((label, index): AttentionAnswer[] => {
    const kind = ALLOW_OPTION.test(label) ? "allow" : DENY_OPTION.test(label) ? "deny" : null;
    return kind ? [{ kind, label, keystroke: optionKeystroke(index) }] : [];
  });
  const offersBoth = answers.some((a) => a.kind === "allow") && answers.some((a) => a.kind === "deny");
  return offersBoth && answers.length === options.length ? answers : [];
}
