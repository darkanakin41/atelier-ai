// Decides what to send to Claude Code's PTY for a human's click on one of
// PermissionGate's rendered option buttons. Only acts when the clicked
// option still matches an actionable option on the CURRENT screen — the
// caller (PermissionGate) computes its buttons at render time, but the
// screen can change by the time the human actually clicks, so this
// recomputes the option list fresh rather than trusting the render-time
// snapshot. Returns null when the option can't be found (the shape isn't
// recognizable, or the option set changed since render), so the caller sends
// nothing rather than guess at keystrokes on someone's real session.

import {
  currentQuestionLine,
  extractPromptOptions,
  isMetaOption,
  questionAnchorIndex,
  type PromptOption,
} from "./classifyScreen";

/** The literal xterm escape sequences for Up/Down arrow key presses. */
const ARROW_DOWN = "\x1b[B";
const ARROW_UP = "\x1b[A";

/** Identifies an option independent of its position — enough to re-find it
 * in a freshly-extracted option list at click time. */
export type OptionTarget = Pick<PromptOption, "label" | "number">;

// The actionable subset of extractPromptOptions' output — meta options
// ("Type something.", "Chat about this") excluded, since there is no
// keystroke that usefully "selects" them, and the whole list dropped when no
// option is cursor-marked, matching computeOptionKeystrokes' own requirement
// below — a button PermissionGate renders but that requirement would always
// refuse is worse than no button at all. Shared by PermissionGate's
// render-time button list and this module's click-time lookup so the two
// can't disagree on what counts as a real, actionable option.
export function actionableOptions(screen: string, idx: number = questionAnchorIndex(screen)): PromptOption[] {
  const options = extractPromptOptions(screen, idx).filter((o) => !isMetaOption(o.label));
  return options.some((o) => o.isCursor) ? options : [];
}

// PermissionGate needs both the actionable option list and the fallback
// question text from the same screen read — computing them separately (as it
// used to) means each one redoes the same toLowerCase()/anchor-search over
// the whole screen. This computes the anchor once and reuses it for both.
export function parsePermissionPrompt(screen: string): { options: PromptOption[]; questionLine: string | null } {
  const idx = questionAnchorIndex(screen);
  return { options: actionableOptions(screen, idx), questionLine: currentQuestionLine(screen, idx) };
}

export function computeOptionKeystrokes(screen: string, target: OptionTarget): string | null {
  const all = extractPromptOptions(screen);
  const options = actionableOptions(screen);
  if (options.length === 0) return null; // no recognizable option list — don't guess
  const cursorPos = options.findIndex((o) => o.isCursor);

  const targetPos = options.findIndex((o) => o.label === target.label && o.number === target.number);
  if (targetPos === -1) return null; // the option set changed since render — don't guess

  const match = options[targetPos];
  // Numbered options are selected directly by their digit — far more robust
  // than replaying N arrow presses from the tracked cursor position in one
  // instant burst, which risks the TUI dropping or miscounting rapid
  // programmatic keys (confirmed live: a 2-step Down+Down+Enter burst landed
  // one option short of the intended target).
  if (match.number) return `${match.number}\r`;

  if (targetPos === cursorPos) return "\r";
  // The arrow presses the TUI actually receives move through EVERY on-screen
  // row, including meta options filtered out of `options` above — so the
  // step count must be measured against the unfiltered list (`all`), not the
  // filtered one, or a meta option sitting between cursor and target would
  // throw off the count and land on the wrong row.
  const cursorAllPos = all.findIndex((o) => o.lineIndex === options[cursorPos].lineIndex);
  const targetAllPos = all.findIndex((o) => o.lineIndex === match.lineIndex);
  const steps = targetAllPos - cursorAllPos;
  const key = steps > 0 ? ARROW_DOWN : ARROW_UP;
  return key.repeat(Math.abs(steps)) + "\r";
}
