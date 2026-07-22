// Decides what to send to Claude Code's PTY for a human's Approve/Deny click
// against a rendered permission prompt (PermissionGate). Only acts when the
// prompt's shape is unambiguous — a "❯"-cursor Yes/No (or numbered Yes/No)
// option list, the same shape classifyScreen's hasClaudeYesNoChoice/
// hasSelectionPrompt already recognize. Returns null when the shape can't be
// confidently read (no option list, or no visible cursor), so the caller
// sends nothing rather than guess at keystrokes on someone's real session.

import { classifyYesNoOptionLine, type YesNoOptionKind } from "./classifyScreen";

export type PermissionAction = "approve" | "deny";

type Option = { lineIndex: number; isCursor: boolean; kind: YesNoOptionKind; isExact: boolean };

/** The literal xterm escape sequences for Up/Down arrow key presses. */
const ARROW_DOWN = "\x1b[B";
const ARROW_UP = "\x1b[A";

export function computeApprovalKeystrokes(screen: string, action: PermissionAction): string | null {
  const lines = screen.split("\n");
  const options: Option[] = [];
  lines.forEach((line, lineIndex) => {
    const classified = classifyYesNoOptionLine(line);
    if (!classified) return;
    options.push({
      lineIndex,
      isCursor: line.trim().startsWith("❯"),
      kind: classified.kind,
      isExact: classified.isExact,
    });
  });
  if (options.length === 0) return null; // no recognizable option list — don't guess

  const cursorPos = options.findIndex((o) => o.isCursor);
  if (cursorPos === -1) return null; // can't tell what's currently highlighted

  const wantKind: YesNoOptionKind = action === "approve" ? "yes" : "no";
  const exactPos = options.findIndex((o) => o.kind === wantKind && o.isExact);
  const anyPos = options.findIndex((o) => o.kind === wantKind);
  const targetPos = exactPos !== -1 ? exactPos : anyPos;
  if (targetPos === -1) return null;

  if (targetPos === cursorPos) return "\r";

  const steps = targetPos - cursorPos;
  const key = steps > 0 ? ARROW_DOWN : ARROW_UP;
  return key.repeat(Math.abs(steps)) + "\r";
}
