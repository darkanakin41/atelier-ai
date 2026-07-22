// Decides what to send to Claude Code's PTY for a human's Approve/Deny click
// against a rendered permission prompt (PermissionGate). Only acts when the
// prompt's shape is unambiguous — a cursor-marked Yes/No (or numbered Yes/No)
// option list, the same shape classifyScreen's hasClaudeYesNoChoice/
// hasSelectionPrompt already recognize. Returns null when the shape can't be
// confidently read (no option list, or no visible cursor), so the caller
// sends nothing rather than guess at keystrokes on someone's real session.

import { classifyYesNoOptionLine, isOptionCursorLine, type YesNoOptionKind } from "./classifyScreen";

export type PermissionAction = "approve" | "deny";

type Option = {
  lineIndex: number;
  isCursor: boolean;
  kind: YesNoOptionKind;
  isExact: boolean;
  /** The option's own leading number ("3" for "3. No"), when numbered. */
  number?: string;
};

/** The literal xterm escape sequences for Up/Down arrow key presses. */
const ARROW_DOWN = "\x1b[B";
const ARROW_UP = "\x1b[A";

function extractOptionNumber(line: string): string | undefined {
  const stripped = line.trim().replace(/^[❯>]+/, "").trimStart();
  return stripped.match(/^(\d+)\.\s*/)?.[1];
}

// A long-running pane's visible viewport can hold a lot of prior scrollback —
// earlier resolved prompts, plain narration, etc. Matching "yes"/"no" option
// lines against the *whole* screen risks a false hit on unrelated text (e.g.
// "Not found", "Nothing to commit") shifting the cursor/target index math.
// Anchor to the current question instead: Claude Code always renders it right
// above its own option list, so scanning from its last occurrence onward
// scopes this to the live prompt. Falls back to the whole screen when no
// question line is present (e.g. a bare "Proceed?\n❯ Yes\n  No" shape).
function currentPromptRegion(screen: string): string {
  const lower = screen.toLowerCase();
  const idx = Math.max(lower.lastIndexOf("do you want to"), lower.lastIndexOf("would you like to"));
  return idx === -1 ? screen : screen.slice(idx);
}

export function computeApprovalKeystrokes(screen: string, action: PermissionAction): string | null {
  const lines = currentPromptRegion(screen).split("\n");
  const options: Option[] = [];
  lines.forEach((line, lineIndex) => {
    const classified = classifyYesNoOptionLine(line);
    if (!classified) return;
    options.push({
      lineIndex,
      isCursor: isOptionCursorLine(line),
      kind: classified.kind,
      isExact: classified.isExact,
      number: extractOptionNumber(line),
    });
  });
  if (options.length === 0) return null; // no recognizable option list — don't guess
  if (!options.some((o) => o.isCursor)) return null; // no visible cursor — not really an active list

  const wantKind: YesNoOptionKind = action === "approve" ? "yes" : "no";
  const exactPos = options.findIndex((o) => o.kind === wantKind && o.isExact);
  const anyPos = options.findIndex((o) => o.kind === wantKind);
  const targetPos = exactPos !== -1 ? exactPos : anyPos;
  if (targetPos === -1) return null;

  const target = options[targetPos];
  // Numbered options are selected directly by their digit — far more robust
  // than replaying N arrow presses from the tracked cursor position in one
  // instant burst, which risks the TUI dropping or miscounting rapid
  // programmatic keys (confirmed live: a 2-step Down+Down+Enter burst landed
  // one option short of the intended target).
  if (target.number) return `${target.number}\r`;

  const cursorPos = options.findIndex((o) => o.isCursor);
  if (targetPos === cursorPos) return "\r";
  const steps = targetPos - cursorPos;
  const key = steps > 0 ? ARROW_DOWN : ARROW_UP;
  return key.repeat(Math.abs(steps)) + "\r";
}
