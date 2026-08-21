// Structural classification of Claude Code's rendered screen, ported from
// herdr's `src/detect/agents/claude_code.rs`. We classify the layout of the
// terminal buffer (prompt box, working chrome, blocked forms) rather than
// scraping raw PTY chunks, which disambiguates the idle composer's `❯` from a
// real selection cursor and keeps "working" sticky while the agent is busy.
//
// "done" here is herdr's `Idle` — the agent has finished and is sitting at its
// composer waiting for input. The producer maps it onto the existing
// SessionEvent model (see usePtySession).
export type ScreenStatus = "working" | "blocked" | "done";

export function classifyScreen(content: string): ScreenStatus {
  const lower = content.toLowerCase();

  if (content.includes("⌕ Search…")) return "done";
  if (lower.includes("ctrl+r to toggle")) return "done";

  if (hasLiveBlockedForm(content)) return "blocked";
  if (hasWorkingChrome(content)) return "working";

  const promptBox = hasPromptBox(content);
  if (!promptBox && hasClaudeBlockedPrompt(content, lower)) return "blocked";
  if (promptBox) return "done";

  return "done";
}

// Claude Code spinner glyphs. The activity verb changes constantly
// ("Processing…", "Pouncing…"), so we key off the glyph + trailing ellipsis.
const SPINNER_CHARS =
  "·✱✲✳✴✵✶✷✸✹✺✻✼✽✾✿❀❁❂❃❇❈❉❊❋✢✣✤✥✦✧✨⊛⊕⊙◉◎◍⁂⁕※⍟☼★☆";

function hasWorkingChrome(content: string): boolean {
  const above = contentAbovePromptBox(content);
  const lower = above.toLowerCase();
  return (
    lower.includes("esc to interrupt") ||
    lower.includes("ctrl+c to interrupt") ||
    hasRunningStatusLine(above) ||
    hasSpinnerActivity(above)
  );
}

function hasPromptBox(content: string): boolean {
  const lines = content.split("\n");
  const top = promptBoxTopBorderIndex(lines);
  if (top === null) return false;
  for (let i = top + 1; i < lines.length; i++) {
    if (isHorizontalRule(lines[i])) break;
    if (lines[i].trimStart().startsWith("❯")) return true;
  }
  return false;
}

function hasClaudeBlockedPrompt(content: string, lower: string): boolean {
  return (
    hasConfirmationPrompt(lower) ||
    lower.includes("do you want to proceed?") ||
    lower.includes("would you like to proceed?") ||
    lower.includes("waiting for permission") ||
    lower.includes("do you want to allow this connection?") ||
    lower.includes("tab to amend") ||
    lower.includes("ctrl+e to explain") ||
    lower.includes("review your answers") ||
    lower.includes("skip interview and plan immediately") ||
    hasClaudeYesNoSelectionPrompt(content)
  );
}

function hasLiveBlockedForm(content: string): boolean {
  const region = contentAfterLastHorizontalRule(content);
  return region.split("\n").some((line) => {
    const lower = line.toLowerCase();
    return (
      lower.includes("enter to select") &&
      lower.includes("esc to cancel") &&
      (lower.includes("tab/arrow keys to navigate") ||
        lower.includes("arrow keys to navigate") ||
        lower.includes("arrows to navigate") ||
        lower.includes("↑/↓ to navigate") ||
        lower.includes("↑↓ to navigate"))
    );
  });
}

function hasRunningStatusLine(above: string): boolean {
  const line = above
    .split("\n")
    .reverse()
    .find((l) => l.trim() !== "");
  if (line === undefined) return false;
  return isBackgroundAgentWaitLine(line) || isStillRunningStatusLine(line);
}

function isBackgroundAgentWaitLine(line: string): boolean {
  let text = line.trim();
  if (!text.startsWith("Waiting for ") && !text.startsWith("waiting for ")) {
    const first = text[0];
    if (!first) return false;
    if (/[a-z0-9]/i.test(first)) return false;
    text = text.slice(1).trimStart();
  }
  const prefix = "waiting for ";
  const lower = text.toLowerCase();
  if (!lower.startsWith(prefix)) return false;
  const rest0 = lower.slice(prefix.length);
  const sp = rest0.indexOf(" ");
  if (sp === -1) return false;
  const count = rest0.slice(0, sp);
  const rest = rest0.slice(sp + 1);
  if (!/^\d+$/.test(count) || Number(count) === 0) return false;
  return rest === "background agent to finish" || rest === "background agents to finish";
}

function isStillRunningStatusLine(line: string): boolean {
  const words = line.toLowerCase().split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    if (!/^\d+$/.test(words[i]) || Number(words[i]) === 0) continue;
    const a = words.slice(i + 1, i + 4);
    if (
      a.length === 3 &&
      (a[0] === "shell" || a[0] === "shells") &&
      a[1] === "still" &&
      a[2] === "running"
    ) {
      return true;
    }
    const b = words.slice(i + 1, i + 5);
    if (
      b.length === 4 &&
      b[0] === "local" &&
      (b[1] === "agent" || b[1] === "agents") &&
      b[2] === "still" &&
      b[3] === "running"
    ) {
      return true;
    }
  }
  return false;
}

export type YesNoOptionKind = "yes" | "no";

// The cursor Claude Code draws on the currently-selected list option. Usually
// "❯", but at least one build/config renders a plain ">" instead — confirmed
// live (a real permission prompt whose options never classified because only
// "❯" was recognized). Shared so option-cursor detection can't drift between
// classifyScreen's own use and permissionKeystrokes' arrow-key targeting.
const OPTION_CURSOR = /^[❯>]/;

export function isOptionCursorLine(line: string): boolean {
  return OPTION_CURSOR.test(line.trim());
}

// Recognizes the line shapes Claude Code renders for a Yes/No or Allow/Deny
// permission choice. "Exact" matches (plain "yes"/"no"/"allow"/"deny" or
// numbered "1. yes"/"2. no") are distinguished from the "yes, and …"/
// "no, and tell claude …"/"allow all edits …" variants, which broaden scope or
// expect a follow-up message. Shared by classifyScreen's blocked-prompt
// detection and permissionKeystrokes' arrow-key targeting.
export function classifyYesNoOptionLine(
  line: string,
): { kind: YesNoOptionKind; isExact: boolean } | null {
  // Strip a leading cursor and an optional "N. " option number — Claude Code
  // doesn't fix "yes" to option 1 or "no" to option 2, and its broader-scope
  // variants aren't always worded "yes, and …"/"no, and tell claude …", so
  // match on the leading word rather than the option's position or exact
  // trailing text.
  const trimmed = line
    .trim()
    .replace(/^[❯>]+/, "")
    .trimStart()
    .replace(/^\d+\.\s*/, "")
    .toLowerCase();
  if (trimmed === "yes" || trimmed === "allow") return { kind: "yes", isExact: true };
  if (trimmed === "no" || trimmed === "deny") return { kind: "no", isExact: true };
  if (trimmed.startsWith("yes") || trimmed.startsWith("allow")) return { kind: "yes", isExact: false };
  if (trimmed.startsWith("no") || trimmed.startsWith("deny")) return { kind: "no", isExact: false };
  return null;
}

// A cursor-marked numbered line only counts as a live yes/no selection when
// that SAME line is the one classifying as yes/no — checking "any cursor line
// exists" and "any yes/no-worded line exists anywhere on screen" separately
// (as this used to) lets an unrelated numbered menu (e.g. "❯ 1. Rebuild
// index") pair up with unrelated narration elsewhere on screen (e.g. "Allowed
// tools: Bash, Read") and falsely classify as blocked.
function hasClaudeYesNoSelectionPrompt(content: string): boolean {
  return content.split("\n").some((line) => {
    const t = line.trim();
    if (!isOptionCursorLine(t) || !/\d/.test(t) || !t.includes(".")) return false;
    return classifyYesNoOptionLine(line) !== null;
  });
}

function hasSpinnerActivity(content: string): boolean {
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    const first = trimmed[0];
    if (first && SPINNER_CHARS.includes(first)) {
      const rest = trimmed.slice(1);
      if (rest.startsWith(" ") && rest.includes("…") && /[a-z0-9]/i.test(rest)) {
        return true;
      }
    }
  }
  return false;
}

// The lead-in phrasing Claude Code uses for a permission/confirmation
// question, lowercase. Shared by classifyScreen's own blocked-prompt
// detection and permissionKeystrokes' arrow-key targeting (via
// lastQuestionAnchorIndex) so both anchor on the same live prompt — an
// unanchored region-of-the-whole-screen fallback risks matching a stale,
// already-resolved prompt still sitting in the viewport instead of the
// current one.
const QUESTION_ANCHOR_PHRASES = ["do you want to", "would you like to", "can i get permission"];

export function lastQuestionAnchorIndex(lower: string): number {
  return Math.max(...QUESTION_ANCHOR_PHRASES.map((phrase) => lower.lastIndexOf(phrase)));
}

// Anchored to the LAST occurrence of the question (not the first) and
// requires an actual cursor-marked line after it, not just the word "yes"
// appearing anywhere in the rest of the screen — a resolved prompt's own
// answer text (e.g. a lingering "Yes" from an earlier, already-answered
// choice still visible in the viewport) would otherwise keep this true
// forever, leaving a pane stuck showing "blocked" after it was resolved.
function hasConfirmationPrompt(lower: string): boolean {
  const pos = lastQuestionAnchorIndex(lower);
  if (pos === -1) return false;
  return lower
    .slice(pos)
    .split("\n")
    .some((line) => isOptionCursorLine(line));
}

// The prompt box is two ─── borders with ❯ between them.
function contentAbovePromptBox(content: string): string {
  const lines = content.split("\n");
  const top = promptBoxTopBorderIndex(lines);
  if (top === null) return content;
  return lines.slice(0, top).join("\n");
}

function contentAfterLastHorizontalRule(content: string): string {
  const lines = content.split("\n");
  let lastRule = -1;
  lines.forEach((line, i) => {
    if (isHorizontalRule(line)) lastRule = i;
  });
  return lines.slice(lastRule + 1).join("\n");
}

function promptBoxTopBorderIndex(lines: string[]): number | null {
  let count = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (isHorizontalRule(lines[i])) {
      count++;
      if (count === 2) return i;
    }
  }
  return null;
}

function isHorizontalRule(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  let n = 0;
  while (n < trimmed.length && trimmed[n] === "─") n++;
  if (n === 0) return false;
  const suffix = trimmed.slice(n).trimStart();
  return suffix === "" || n >= 3;
}
