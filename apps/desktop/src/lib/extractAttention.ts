import { classifyScreen } from "./classifyScreen";
import { HIDDEN_CHARACTER } from "./hiddenCharacters";
import type { SessionAttention } from "./workspaceTypes";

/** What one screen shows of a prompt, before it has an identity (see promptTracker). */
export type PromptCapture = Pick<
  SessionAttention,
  "tool" | "command" | "options" | "summary" | "detail" | "complete"
>;

const BOX_GLYPHS = "│╭╮╰╯├┤┌┐└┘┏┓┗┛┳╋┣┫┻─";
const LEADING_BOX = new RegExp(`^[\\s${BOX_GLYPHS}]+`);
const TRAILING_BOX = new RegExp(`[\\s${BOX_GLYPHS}]+$`);

const TOOL_NAMES = ["Bash", "Edit", "Write", "Read", "WebFetch", "Grep", "Glob", "Task", "NotebookEdit", "MultiEdit"];
const TOOL_WITH_KIND = new Set(["Bash", "Edit", "Write", "Read"]);

const QUESTION_ANCHORS = [/^do you want to\b/i, /^would you like to\b/i, /^can i get permission\b/i];

const BLOCKED_PHRASES = [
  "waiting for permission",
  "tab to amend",
  "ctrl+e to explain",
  "review your answers",
  "skip interview and plan immediately",
];

const NUMBERED_OPTION = /^[❯>]?\s*(\d+)\.(?!\d)\s*(\S.*)$/;
const FOOTER_HINT = /^(?:enter|esc|tab|ctrl|shift|[↑?])/i;
const KNOWN_FOOTER_HINTS = new Set([
  "enter to select",
  "enter to confirm",
  "esc to cancel",
  "tab to amend",
  "ctrl+e to explain",
  "? for shortcuts",
  "↑/↓ to navigate",
  "↑↓ to navigate",
  "arrow keys to navigate",
  "arrows to navigate",
  "tab/arrow keys to navigate",
]);

// Text that can differ from what runs: Claude's own "left out here" mark, hidden
// characters, and characters that pass for others. Claude draws its prompts with
// plain spaces only, so any other space comes from the text it shows.
const UNRELIABLE_TEXT = [
  /…/,
  HIDDEN_CHARACTER,
  /[^\P{Zs} ]/u,
  /(?!\p{Script=Latin})\p{L}/u,
  /[\uff00-\uffef]/,
];

function stripBoxBorders(line: string): string {
  return line.replace(LEADING_BOX, "").replace(TRAILING_BOX, "");
}

function isRule(line: string): boolean {
  return /^(?:─+$|─{3})/.test(line.trim());
}

function isQuestionLine(text: string): boolean {
  return QUESTION_ANCHORS.some((re) => re.test(text));
}

function isBlockedPhraseLine(text: string): boolean {
  const lower = text.toLowerCase();
  return BLOCKED_PHRASES.some((phrase) => lower.includes(phrase));
}

function isPlainYesNoOption(text: string): boolean {
  return /^[❯>]?\s*(?:yes|no|allow|deny)\b(?:\s*,.*)?$/i.test(text.trim());
}

function isFooter(text: string): boolean {
  if (!FOOTER_HINT.test(text)) return false;
  const lower = text.toLowerCase();
  return (
    lower.includes("enter to select") ||
    lower.includes("esc to cancel") ||
    lower.includes("to navigate") ||
    lower.includes("for shortcuts") ||
    lower.includes("tab to amend") ||
    lower.includes("ctrl+e to explain")
  );
}

function isKnownFooter(text: string): boolean {
  return text.toLowerCase().split(" · ").every((hint) => KNOWN_FOOTER_HINTS.has(hint));
}

function toolForLine(text: string): string | undefined {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  if (/^(?:create|overwrite)\s+file\b/.test(lower)) return "Write";
  for (const tool of TOOL_NAMES) {
    const name = tool.toLowerCase();
    if (lower === name) return tool;
    if (TOOL_WITH_KIND.has(tool) && new RegExp(`^${name}\\s+(?:file|command)\\b`, "i").test(trimmed)) {
      return tool;
    }
  }
  return undefined;
}

function isPlainHeading(text: string): boolean {
  return /^\w+(?: (?:file|command))?$/.test(text.trim());
}

function withoutTrailingComposer(lines: string[]): string[] {
  let ruleCount = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!isRule(lines[i])) continue;
    ruleCount++;
    if (ruleCount !== 2) continue;
    const between = lines.slice(i + 1);
    const hasComposerCursor = between.some((line) => {
      const trimmed = line.trim();
      return trimmed.startsWith("❯") && !NUMBERED_OPTION.test(trimmed) && !isPlainYesNoOption(trimmed);
    });
    return hasComposerCursor ? lines.slice(0, i) : lines;
  }
  return lines;
}

function lastIndexWhere<T>(items: T[], matches: (item: T, index: number) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) {
    if (matches(items[i], i)) return i;
  }
  return -1;
}

function findQuestion(lines: string[]): number {
  const clean = lines.map((line) => stripBoxBorders(line));
  const question = lastIndexWhere(clean, isQuestionLine);
  if (question !== -1) return question;
  const phrase = lastIndexWhere(clean, (text) => isBlockedPhraseLine(text) && !isFooter(text));
  if (phrase !== -1) return phrase;
  const firstOption = lastIndexWhere(clean, (text) => NUMBERED_OPTION.exec(text)?.[1] === "1");
  return lastIndexWhere(clean, (text, i) => text !== "" && (firstOption === -1 || i < firstOption));
}

type Answers = { question: string; options: string[]; complete: boolean };

/** Reads everything from the question down. Any row it cannot place makes the reading incomplete. */
function readAnswers(lines: string[], questionIndex: number): Answers {
  let question = stripBoxBorders(lines[questionIndex]);
  const numbered: string[] = [];
  const plain: string[] = [];
  let complete = isQuestionLine(question);
  let optionsEnded = false;

  for (const line of lines.slice(questionIndex + 1)) {
    const text = stripBoxBorders(line);
    if (text === "") {
      if (numbered.length > 0) optionsEnded = true;
      continue;
    }
    if (isFooter(text)) {
      if (!isKnownFooter(text)) complete = false;
      optionsEnded = true;
      continue;
    }
    const option = NUMBERED_OPTION.exec(text);
    if (option) {
      if (optionsEnded || Number(option[1]) !== numbered.length + 1) complete = false;
      numbered.push(option[2]);
    } else if (numbered.length > 0) {
      if (optionsEnded) complete = false;
      else numbered[numbered.length - 1] += ` ${text}`;
    } else if (isPlainYesNoOption(text)) {
      plain.push(text.replace(/^[❯>]\s*/, ""));
    } else if (!question.endsWith("?")) {
      question += ` ${text}`;
    } else {
      complete = false;
    }
  }

  return {
    question,
    options: numbered.length > 0 ? numbered : plain,
    complete: complete && question.endsWith("?") && numbered.length > 0 && plain.length === 0,
  };
}

type Body = { rows: string[]; topEdge: number };

/**
 * Reads up from the question to the prompt's own top edge. Claude draws the
 * edge at column 0 and always indents (or boxes) what is inside it, so text in a
 * command cannot pass for the edge. Everything between the two is kept: a row is
 * never dropped because of what it says.
 */
function readBody(lines: string[], questionIndex: number): Body {
  const boxed = /^\s*│/.test(lines[questionIndex]);
  const rows: string[] = [];
  for (let i = questionIndex - 1; i >= 0; i--) {
    const line = lines[i];
    if (boxed) {
      if (/^\s*[╭┌]/.test(line)) return { rows, topEdge: i };
      if (!/^\s*│/.test(line)) break;
      rows.unshift(line.replace(/^\s*│/, "").replace(/│\s*$/, "").trimEnd());
    } else {
      if (/^─{3,}$/.test(line)) return { rows, topEdge: i };
      const isDiffEdge = /^╌+$/.test(line);
      if (line !== "" && !/^\s/.test(line) && !isDiffEdge) break;
      rows.unshift(line);
    }
  }
  return { rows, topEdge: -1 };
}

function trimBlankEnds(rows: string[]): string[] {
  const first = rows.findIndex((row) => row.trim() !== "");
  if (first === -1) return [];
  return rows.slice(first, lastIndexWhere(rows, (row) => row.trim() !== "") + 1);
}

function withoutCommonIndent(rows: string[]): string[] {
  const indents = rows.filter((row) => row.trim() !== "").map((row) => row.search(/\S/));
  const indent = Math.min(...indents);
  return rows.map((row) => row.slice(indent));
}

function firstPathToken(text: string): string | undefined {
  for (const raw of text.split(/\s+/)) {
    const token = raw.replace(/^[`"'([{]+/, "").replace(/[`"')\]}>,.;:!?]+$/, "");
    if (!token) continue;
    if (token.includes("/") || /\.[A-Za-z0-9]{1,8}$/.test(token)) return token;
  }
  return undefined;
}

function buildSummary(tool: string | undefined, path: string | undefined): string {
  switch (tool) {
    case "Bash":
      return "Claude wants to run a Bash command";
    case "Edit":
      return path ? `Claude wants to edit ${path}` : "Claude wants to edit a file";
    case "Write":
      return path ? `Claude wants to write ${path}` : "Claude wants to write a file";
    case "Read":
      return path ? `Claude wants to read ${path}` : "Claude wants to read a file";
    case "WebFetch":
      return "Claude wants to fetch a URL";
    case "Grep":
      return "Claude wants to search the codebase";
    case "Glob":
      return "Claude wants to find files";
    case "Task":
      return "Claude wants to launch a subagent";
    case "NotebookEdit":
      return "Claude wants to edit a notebook";
    case "MultiEdit":
      return "Claude wants to edit multiple files";
    default:
      return "Claude needs your input";
  }
}

/**
 * `wrapped[i]` says that the terminal itself folded row `i` from the row above.
 * Claude breaks its own lines, so a folded row means the screen has not been
 * redrawn since a resize and its left edge can no longer be trusted.
 */
export function extractAttention(screen: string, wrapped: boolean[] = []): PromptCapture | null {
  if (classifyScreen(screen) !== "blocked") return null;

  const allLines = screen.split("\n").map((line) => line.trimEnd());
  const lines = withoutTrailingComposer(allLines);
  const questionIndex = findQuestion(lines);
  if (questionIndex === -1) return null;

  const { question, options, complete: answersComplete } = readAnswers(lines, questionIndex);
  const { rows, topEdge } = readBody(lines, questionIndex);
  const block = trimBlankEnds(rows);
  const tool = block.length > 0 ? toolForLine(block[0]) : undefined;
  const body = withoutCommonIndent(trimBlankEnds(tool ? block.slice(1) : block));
  const heading = tool && !isPlainHeading(block[0]) ? [block[0].trim()] : [];
  const command = [...heading, ...body].join("\n");
  const path = tool === "Edit" || tool === "Write" || tool === "Read" ? firstPathToken(body.join("\n")) : undefined;

  // Not the cleaned rows: trimming them also removes some of these characters.
  const promptText = screen.split("\n").slice(topEdge).join("\n");
  const complete =
    answersComplete &&
    topEdge !== -1 &&
    tool !== undefined &&
    body.length > 0 &&
    lines === allLines &&
    !wrapped.slice(topEdge).some(Boolean) &&
    !UNRELIABLE_TEXT.some((pattern) => pattern.test(promptText));

  return {
    tool,
    command: command || undefined,
    options,
    summary: buildSummary(tool, path),
    detail: question,
    complete,
  };
}
