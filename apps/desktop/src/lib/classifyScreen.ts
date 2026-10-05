// Structural classification of Claude Code's rendered screen, ported from
// herdr's `src/detect/agents/claude_code.rs`. We classify the layout of the
// terminal buffer (prompt box, working chrome, blocked forms) rather than
// scraping raw PTY chunks, which disambiguates the idle composer's `❯` from a
// real selection cursor and keeps "working" sticky while the agent is busy.
//
// "done" here is herdr's `Idle` — the agent has finished and is sitting at its
// composer waiting for input. The producer maps it onto the existing
// SessionEvent model (see usePtySession).
//
// These patterns are tied to the current Claude Code TUI's rendering and can
// drift silently if that rendering changes, with no compile-time signal —
// only the hand-written fixtures in classifyScreen.test.ts catch it.
export type ScreenStatus = "working" | "blocked" | "done";

export function classifyScreen(content: string): ScreenStatus {
  const lower = content.toLowerCase();
  const lines = content.split("\n");

  if (content.includes("⌕ Search…")) return "done";
  if (lower.includes("ctrl+r to toggle")) return "done";

  if (hasLiveBlockedForm(lines)) return "blocked";
  if (hasWorkingChrome(lines)) return "working";

  const promptBox = hasPromptBox(lines);
  if (!promptBox && hasClaudeBlockedPrompt(lower, lines)) return "blocked";
  if (promptBox) return "done";

  return "done";
}

// Claude Code spinner glyphs. The activity verb changes constantly
// ("Processing…", "Pouncing…"), so we key off the glyph + trailing ellipsis.
const SPINNER_CHARS =
  "·✱✲✳✴✵✶✷✸✹✺✻✼✽✾✿❀❁❂❃❇❈❉❊❋✢✣✤✥✦✧✨⊛⊕⊙◉◎◍⁂⁕※⍟☼★☆";

function hasWorkingChrome(lines: string[]): boolean {
  const above = linesAbovePromptBox(lines);
  return (
    hasInterruptChrome(trailingFooterBlock(above)) ||
    hasRunningStatusLine(above) ||
    hasSpinnerActivity(above)
  );
}

// The contiguous run of non-blank lines at the very end of the region above
// the prompt box — the live status footer. In normal rendering, pasted or
// scrollback text is separated from that footer by at least one blank line,
// so bounding the interrupt-chrome match to this block (rather than the
// single last line) keeps most of the same blast-radius reduction while
// still tolerating a status line followed by its own continuation/sub-line
// (e.g. a background-shell note) with no blank line between them.
function trailingFooterBlock(above: string[]): string[] {
  const block: string[] = [];
  for (let i = above.length - 1; i >= 0; i--) {
    if (above[i].trim() === "") break;
    block.unshift(above[i]);
  }
  return block;
}

function hasInterruptChrome(footer: string[]): boolean {
  return footer.some((line) => {
    const lower = line.toLowerCase();
    return lower.includes("esc to interrupt") || lower.includes("ctrl+c to interrupt");
  });
}

function hasPromptBox(lines: string[]): boolean {
  const top = promptBoxTopBorderIndex(lines);
  if (top === null) return false;
  for (let i = top + 1; i < lines.length; i++) {
    if (isHorizontalRule(lines[i])) break;
    if (lines[i].trimStart().startsWith("❯")) return true;
  }
  return false;
}

// Phrases that are only meaningful as a LIVE prompt/footer — Claude always
// renders them as the last thing on screen until the human responds, with
// nothing but blank lines or trailing chrome after. Matching them anywhere in
// the whole screen (as a plain .includes()) also matches a STALE copy: an
// earlier interview/confirmation that already got asked and resolved, whose
// footer text is still sitting inside the terminal's currently-visible
// window because later narration (e.g. a long findings dump) hasn't scrolled
// it out yet. Requiring the phrase's own line to be trailing — nothing
// substantive follows it — is what distinguishes "still waiting" from "this
// already happened".
const TRAILING_BLOCKED_PHRASES = [
  "do you want to proceed?",
  "would you like to proceed?",
  "waiting for permission",
  "do you want to allow this connection?",
  "tab to amend",
  "ctrl+e to explain",
  "review your answers",
  "skip interview and plan immediately",
];

function isTrailingPhrase(lower: string, phrase: string): boolean {
  const idx = lower.lastIndexOf(phrase);
  if (idx === -1) return false;
  const lineEnd = lower.indexOf("\n", idx);
  const after = lineEnd === -1 ? "" : lower.slice(lineEnd + 1);
  return after.split("\n").every((line) => line.trim() === "" || isTrailingChromeLine(line) || isBoxBorderLine(line));
}

function hasClaudeBlockedPrompt(lower: string, lines: string[]): boolean {
  return (
    hasConfirmationPrompt(lower) ||
    TRAILING_BLOCKED_PHRASES.some((phrase) => isTrailingPhrase(lower, phrase)) ||
    hasClaudeYesNoSelectionPrompt(lines)
  );
}

function hasLiveBlockedForm(lines: string[]): boolean {
  const region = linesAfterLastHorizontalRule(lines);
  return region.some((line) => {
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

function lastNonBlankLine(above: string[]): string | undefined {
  return above
    .slice()
    .reverse()
    .find((l) => l.trim() !== "");
}

function hasRunningStatusLine(above: string[]): boolean {
  const line = lastNonBlankLine(above);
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

// The cursor Claude Code draws on the currently-selected list option. Usually
// "❯", but at least one build/config renders a plain ">" instead — confirmed
// live (a real permission prompt whose options never classified because only
// "❯" was recognized).
const OPTION_CURSOR = /^[❯>]/;

function isOptionCursorLine(line: string): boolean {
  return OPTION_CURSOR.test(line.trim());
}

// Recognizes the line shapes Claude Code renders for a Yes/No or Allow/Deny
// permission choice: plain "yes"/"no"/"allow"/"deny" (optionally numbered), or
// the "yes, and …"/"no, and tell claude …"/"allow all edits …" variants.
function isYesNoOptionLine(line: string): boolean {
  // Strip a leading cursor and an optional "N. " option number — Claude Code
  // doesn't fix "yes" to option 1 or "no" to option 2, and its broader-scope
  // variants aren't always worded "yes, and …"/"no, and tell claude …", so
  // match on the leading word rather than the option's position or exact
  // trailing text.
  const trimmed = line
    .trim()
    .replace(/^[❯>]+/, "")
    .trimStart()
    .replace(/^\d+\.(?!\d)\s*/, "")
    .toLowerCase();
  if (["yes", "no", "allow", "deny"].includes(trimmed)) return true;
  // Every broaden-scope variant Claude Code actually renders puts a comma
  // right after the keyword ("Yes, and don't ask again", "No, and tell
  // Claude what to do differently") — a bare word-boundary check would also
  // match plain narration that happens to start with the same word ("No
  // files changed", "Nothing to commit"). "Allow all edits…" is the one
  // real exception (no comma), so it gets its own literal shape.
  return /^(yes|no|deny)\s*,/.test(trimmed) || /^allow\s+all\b/.test(trimmed);
}

// A cursor-marked numbered line only counts as a live yes/no selection when
// that SAME line is the one classifying as yes/no — checking "any cursor line
// exists" and "any yes/no-worded line exists anywhere on screen" separately
// (as this used to) lets an unrelated numbered menu (e.g. "❯ 1. Rebuild
// index") pair up with unrelated narration elsewhere on screen (e.g. "Allowed
// tools: Bash, Read") and falsely classify as blocked.
function hasClaudeYesNoSelectionPrompt(lines: string[]): boolean {
  return lines.some((line) => {
    const t = line.trim();
    if (!isOptionCursorLine(t) || !/\d/.test(t) || !t.includes(".")) return false;
    return isYesNoOptionLine(line);
  });
}

// The "(?!\d)" excludes decimal numbers ("1.5 seconds elapsed") from being
// mistaken for option "1." — a real option always has non-digit text (or
// nothing) right after the ".".
const OPTION_NUMBER = /^\s*[❯>]?\s*\d+\.(?!\d)\s*/;

function isNumberedOptionLine(line: string): boolean {
  return OPTION_NUMBER.test(line);
}

// Chrome that can trail a live prompt's question — an option row, a rule, or
// the "Enter to select"-style keybinding hint.
const FOOTER_HINT_PATTERNS = [/esc to cancel/i, /to navigate/i, /to select/i, /for shortcuts/i];

function isTrailingChromeLine(line: string): boolean {
  return (
    isHorizontalRule(line) ||
    FOOTER_HINT_PATTERNS.some((re) => re.test(line)) ||
    isNumberedOptionLine(line) ||
    isOptionCursorLine(line) ||
    isYesNoOptionLine(line)
  );
}

function hasSpinnerActivity(lines: string[]): boolean {
  for (const line of lines) {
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
// question, lowercase.
const QUESTION_ANCHOR_PHRASES = ["do you want to", "would you like to", "can i get permission"];

function lastQuestionAnchorIndex(lower: string): number {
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
function linesAbovePromptBox(lines: string[]): string[] {
  const top = promptBoxTopBorderIndex(lines);
  if (top === null) return lines;
  return lines.slice(0, top);
}

function linesAfterLastHorizontalRule(lines: string[]): string[] {
  let lastRule = -1;
  lines.forEach((line, i) => {
    if (isHorizontalRule(line)) lastRule = i;
  });
  return lines.slice(lastRule + 1);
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

// A rounded-box border/side line (Claude's interview/plan picker renders
// inside one, unlike the straight ─── rules isHorizontalRule matches) — pure
// box-drawing glyphs and whitespace, no real text. Box-drawing characters
// essentially never appear in Claude's narrative output, so this can't
// reintroduce the stale-text false positive isTrailingPhrase exists to fix.
const BOX_BORDER_CHARS = /^[─│╭╮╰╯├┤┌┐└┘┏┓┗┛┳┻┣┫╋\s]+$/;

function isBoxBorderLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed !== "" && BOX_BORDER_CHARS.test(trimmed);
}
