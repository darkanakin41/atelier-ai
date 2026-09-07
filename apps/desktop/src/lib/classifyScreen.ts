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
    .replace(/^\d+\.(?!\d)\s*/, "")
    .toLowerCase();
  if (trimmed === "yes" || trimmed === "allow") return { kind: "yes", isExact: true };
  if (trimmed === "no" || trimmed === "deny") return { kind: "no", isExact: true };
  // Every broaden-scope variant Claude Code actually renders puts a comma
  // right after the keyword ("Yes, and don't ask again", "No, and tell
  // Claude what to do differently") — a bare word-boundary check would also
  // match plain narration that happens to start with the same word ("No
  // files changed", "Nothing to commit"). "Allow all edits…" is the one
  // real exception (no comma), so it gets its own literal shape.
  if (/^yes\s*,/.test(trimmed)) return { kind: "yes", isExact: false };
  if (/^(no|deny)\s*,/.test(trimmed)) return { kind: "no", isExact: false };
  if (/^allow\s+all\b/.test(trimmed)) return { kind: "yes", isExact: false };
  return null;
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
    return classifyYesNoOptionLine(line) !== null;
  });
}

// A long-running pane's visible viewport can hold a lot of prior scrollback —
// earlier resolved prompts, plain narration, etc. Matching option lines
// against the *whole* screen risks a false hit on unrelated text (e.g. "Not
// found", "Nothing to commit") shifting the option/cursor index math. Anchor
// to the current question instead: Claude Code always renders it right above
// its own option list, so scanning from its last occurrence onward scopes
// this to the live prompt. Falls back to the whole screen when no question
// line is present (e.g. a bare "Proceed?\n❯ Yes\n  No" shape). Shared by
// permissionKeystrokes' option targeting and extractPromptOptions below, so
// the two can't drift on what counts as "current".
export function currentPromptRegion(screen: string, idx: number = questionAnchorIndex(screen)): string {
  return idx === -1 ? screen : screen.slice(idx);
}

export type PromptOption = {
  lineIndex: number;
  /** Cleaned label text — cursor marker and leading "N. " stripped. */
  label: string;
  /** The option's own leading number ("3" for "3. No"), when numbered. */
  number?: string;
  isCursor: boolean;
};

// The "(?!\d)" excludes decimal numbers ("1.5 seconds elapsed") from being
// mistaken for option "1." — a real option always has non-digit text (or
// nothing) right after the ".".
const OPTION_NUMBER = /^\s*[❯>]?\s*\d+\.(?!\d)\s*/;

function isNumberedOptionLine(line: string): boolean {
  return OPTION_NUMBER.test(line);
}

function stripCursorAndNumber(line: string): { label: string; number?: string } {
  const rest = line.trim().replace(/^[❯>]+/, "").trimStart();
  const numbered = rest.match(/^(\d+)\.(?!\d)\s*(.*)$/);
  if (numbered) return { label: numbered[2].trim(), number: numbered[1] };
  return { label: rest };
}

function leadingWhitespace(line: string): number {
  return line.match(/^\s*/)?.[0].length ?? 0;
}

// A line is a plain continuation of the option immediately above/below it —
// blank, or indented deeper than the cursor's own option (Claude Code's
// per-option description lines, e.g. "    Ask permission to read a file…").
// It never becomes an option itself; it just doesn't end the block.
function isContinuationLine(line: string, baseIndent: number): boolean {
  if (line.trim() === "") return true;
  return leadingWhitespace(line) > baseIndent;
}

// Extracts every real, selectable option from the current prompt — not just
// yes/no/allow/deny-shaped ones — so PermissionGate can render a button per
// genuine on-screen choice instead of a fixed Approve/Deny pair. An option
// line is either numbered ("1. Read a file", cursor or not — numbers are
// unambiguous markers) or one of Claude Code's unnumbered Yes/No lines (the
// only shape it renders without numbers): the latter is detected by reusing
// classifyYesNoOptionLine rather than a second keyword list, so the two
// detection paths can't drift apart.
//
// The scan walks outward from the visible cursor line, collecting only a
// CONTIGUOUS block: continuation lines (blank/indented) are skipped over,
// but a numbered line only continues the block if its number is exactly one
// more/less than its neighbor — an unrelated numbered list (e.g. a plan
// Claude printed above the actual question) breaks the sequence and ends the
// walk there, rather than merging into the real menu. Falls back to scanning
// the whole region when no option-shaped cursor line is found — that shape
// isn't a live, selectable list anyway (callers that care require a cursor
// before acting on the result, e.g. computeOptionKeystrokes).
export function extractPromptOptions(screen: string, idx: number = questionAnchorIndex(screen)): PromptOption[] {
  const region = currentPromptRegion(screen, idx);
  const lines = region.split("\n");

  const isOptionShaped = (line: string) => isNumberedOptionLine(line) || classifyYesNoOptionLine(line) !== null;

  let cursorLineIndex = -1;
  lines.forEach((line, i) => {
    if (isOptionCursorLine(line) && isOptionShaped(line)) cursorLineIndex = i;
  });
  if (cursorLineIndex === -1) {
    lines.forEach((line, i) => {
      if (isOptionCursorLine(line)) cursorLineIndex = i;
    });
  }

  let start = 0;
  let end = lines.length - 1;
  if (cursorLineIndex !== -1) {
    const baseIndent = leadingWhitespace(lines[cursorLineIndex]);
    const cursorNumber = Number(stripCursorAndNumber(lines[cursorLineIndex]).number ?? NaN);

    start = cursorLineIndex;
    let expectedUp = cursorNumber;
    for (let i = cursorLineIndex - 1; i >= 0; i--) {
      const line = lines[i];
      if (isNumberedOptionLine(line)) {
        const n = Number(stripCursorAndNumber(line).number);
        if (Number.isNaN(expectedUp) || n !== expectedUp - 1) break;
        expectedUp = n;
      } else if (!isContinuationLine(line, baseIndent) && classifyYesNoOptionLine(line) === null) {
        break;
      }
      start = i;
    }

    end = cursorLineIndex;
    let expectedDown = cursorNumber;
    for (let i = cursorLineIndex + 1; i < lines.length; i++) {
      const line = lines[i];
      if (isNumberedOptionLine(line)) {
        const n = Number(stripCursorAndNumber(line).number);
        if (Number.isNaN(expectedDown) || n !== expectedDown + 1) break;
        expectedDown = n;
      } else if (!isContinuationLine(line, baseIndent) && classifyYesNoOptionLine(line) === null) {
        break;
      }
      end = i;
    }
  }

  const options: PromptOption[] = [];
  for (let lineIndex = start; lineIndex <= end; lineIndex++) {
    const line = lines[lineIndex];
    const isNumbered = isNumberedOptionLine(line);
    const isYesNo = classifyYesNoOptionLine(line) !== null;
    if (!isNumbered && !isYesNo) continue;
    const { label, number } = stripCursorAndNumber(line);
    if (!label) continue;
    options.push({ lineIndex, label, number, isCursor: isOptionCursorLine(line) });
  }
  return options;
}

// Pure free-text/meta options invite typing a free-form response or an
// open-ended conversation rather than a direct answer — there's no PTY
// keystroke that "selects" them in a useful way, so PermissionGate excludes
// them from its button list. Matched by prefix/substring rather than the
// exact fixture wording ("Type something.", "Chat about this") since Claude
// Code's phrasing varies across builds (e.g. "Type your own response…",
// "Chat about this instead") but stays in the same spirit.
const META_OPTION_PATTERNS = [/^type\b/i, /\bchat about\b/i];

export function isMetaOption(label: string): boolean {
  return META_OPTION_PATTERNS.some((re) => re.test(label));
}

// Trailing chrome that sits BELOW Claude's actual question when a live
// picker is on screen but didn't classify as actionable (e.g. no option is
// cursor-marked yet) — an option row, a box border, or the "Enter to
// select"-style keybinding hint. currentQuestionLine walks past these so it
// doesn't hand PermissionGate a menu row or hint text as "the question".
const FOOTER_HINT_PATTERNS = [/esc to cancel/i, /to navigate/i, /to select/i, /for shortcuts/i];

function isTrailingChromeLine(line: string): boolean {
  return (
    isHorizontalRule(line) ||
    FOOTER_HINT_PATTERNS.some((re) => re.test(line)) ||
    isNumberedOptionLine(line) ||
    isOptionCursorLine(line) ||
    classifyYesNoOptionLine(line) !== null
  );
}

// The likely question text when no actionable options were found —
// PermissionGate falls back to a bare "Respond in the terminal" label in
// that case, which leaves the human hunting through a long pane (e.g. a
// multi-paragraph findings dump) for whatever Claude actually asked.
export function currentQuestionLine(screen: string, idx: number = questionAnchorIndex(screen)): string | null {
  // Snap to the start of the anchor's own line rather than slicing mid-line
  // (currentPromptRegion's char-offset slice is fine for its other callers,
  // which only match line *shapes*, but here the region's own text is
  // rendered to the human, so a partial first line would clip it).
  const region = idx === -1 ? screen : screen.slice(screen.lastIndexOf("\n", idx) + 1);
  const lines = region.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (isTrailingChromeLine(lines[i])) continue;
    const trimmed = lines[i].trim();
    if (trimmed) return trimmed;
  }
  return null;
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

// Lowercasing the whole screen and scanning it for the question anchor is the
// expensive part of both extractPromptOptions and currentQuestionLine — this
// computes it once so callers that need both (see permissionKeystrokes'
// parsePermissionPrompt) don't redo it per call.
export function questionAnchorIndex(screen: string): number {
  return lastQuestionAnchorIndex(screen.toLowerCase());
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
