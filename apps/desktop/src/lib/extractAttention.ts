import { classifyScreen } from "./classifyScreen";
import type { SessionAttention } from "./workspaceTypes";

const LEADING_BOX = /^[\s│╭╮╰╯├┤┌┐└┘┏┓┗┛┳╋┣┫┻─]+/;
const TRAILING_BOX = /[\s│╭╮╰╯├┤┌┐└┘┏┓┗┛┳╋┣┫┻─]+$/;
const BOX_ONLY = /^[─│╭╮╰╯├┤┌┐└┘┏┓┗┛┳╋┣┫┻\s]+$/;

const TOOL_NAMES = ["Bash", "Edit", "Write", "Read", "WebFetch", "Grep", "Glob", "Task", "NotebookEdit", "MultiEdit"];
const TOOL_WITH_KIND = new Set(["Bash", "Edit", "Write", "Read"]);

const QUESTION_ANCHORS = [/^do you want to\b/i, /^would you like to\b/i, /^can i get permission\b/i];

const BLOCKED_PHRASES = [
  "do you want to proceed?",
  "would you like to proceed?",
  "waiting for permission",
  "do you want to allow this connection?",
  "tab to amend",
  "ctrl+e to explain",
  "review your answers",
  "skip interview and plan immediately",
];

const OPTION_NUMBER = /^[❯>]?\s*\d+\.(?!\d)\s*\S/;

function stripBoxBorders(line: string): string {
  return line.replace(LEADING_BOX, "").replace(TRAILING_BOX, "");
}

function isBoxBorderLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed !== "" && BOX_ONLY.test(trimmed);
}

function isRule(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  let run = 0;
  while (run < trimmed.length && trimmed[run] === "─") run++;
  if (run === 0) return false;
  return trimmed.slice(run).trim() === "" || run >= 3;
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

function isOptionLine(text: string): boolean {
  return OPTION_NUMBER.test(text.trim()) || isPlainYesNoOption(text);
}

function isChrome(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("enter to select") ||
    lower.includes("esc to cancel") ||
    lower.includes("to navigate") ||
    lower.includes("to select") ||
    lower.includes("for shortcuts") ||
    lower.includes("tab to amend") ||
    lower.includes("ctrl+e to explain")
  );
}

function toolForLine(text: string): string | undefined {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  for (const tool of TOOL_NAMES) {
    const name = tool.toLowerCase();
    if (lower === name) return tool;
    if (TOOL_WITH_KIND.has(tool) && new RegExp(`^${name}\\s+(?:file|command)\\b`, "i").test(trimmed)) {
      return tool;
    }
  }
  return undefined;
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
      return trimmed.startsWith("❯") && !OPTION_NUMBER.test(trimmed) && !isPlainYesNoOption(trimmed);
    });
    return hasComposerCursor ? lines.slice(0, i) : lines;
  }
  return lines;
}

function lastNonBlankIndex(lines: string[]): number {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim() !== "") return i;
  }
  return -1;
}

function promptAnchorIndex(lines: string[]): number {
  let question = -1;
  let option = -1;
  for (let i = 0; i < lines.length; i++) {
    const clean = stripBoxBorders(lines[i]).trim();
    if (!clean || isBoxBorderLine(lines[i])) continue;
    if (isQuestionLine(clean) || isBlockedPhraseLine(clean)) question = i;
    if (isOptionLine(clean)) option = i;
  }
  return question !== -1 ? question : option;
}

function liveBlockStart(lines: string[], anchor: number): number {
  let lowerBound = 0;
  for (let i = anchor; i >= 0; i--) {
    if (/^\s*[●⏺]\s/.test(lines[i])) {
      lowerBound = i + 1;
      break;
    }
  }

  for (let i = anchor; i >= lowerBound; i--) {
    if (!lines[i].includes("╭") && !lines[i].includes("┌")) continue;
    const closedBeforeAnchor = lines.slice(i + 1, anchor + 1).some((line) => line.includes("╰") || line.includes("└"));
    if (!closedBeforeAnchor) return i;
  }

  for (let i = anchor; i >= lowerBound; i--) {
    if (!toolForLine(stripBoxBorders(lines[i]).trim())) continue;
    const closedAfter = lines.slice(i + 1, anchor + 1).some((line) => line.includes("╰") || line.includes("└"));
    if (!closedAfter) return i;
  }

  for (let i = anchor; i >= lowerBound; i--) {
    if (isRule(lines[i])) return Math.max(lowerBound, i + 1);
  }

  let start = anchor;
  while (start > lowerBound && lines[start - 1].trim() !== "") start--;
  return start;
}

function extractTool(block: string[]): string | undefined {
  for (const line of block) {
    const tool = toolForLine(stripBoxBorders(line).trim());
    if (tool) return tool;
  }
  return undefined;
}

function extractOptions(block: string[]): string[] {
  const numbered: string[] = [];
  const plain: string[] = [];
  for (const line of block) {
    const clean = stripBoxBorders(line).trim();
    if (!clean) continue;
    const numberedMatch = clean.match(/^[❯>]?\s*\d+\.(?!\d)\s*(.+)$/);
    if (numberedMatch) {
      numbered.push(numberedMatch[1].trim());
      continue;
    }
    if (isPlainYesNoOption(clean)) {
      plain.push(clean.replace(/^[❯>]\s*/, "").trim());
    }
  }
  return numbered.length > 0 ? numbered : plain;
}

function isPlausibleCommandLine(text: string): boolean {
  return (
    text !== "" &&
    !toolForLine(text) &&
    !isQuestionLine(text) &&
    !isBlockedPhraseLine(text) &&
    !isOptionLine(text) &&
    !isChrome(text) &&
    !isBoxBorderLine(text)
  );
}

function extractCommand(block: string[]): string | undefined {
  for (const line of block) {
    const clean = stripBoxBorders(line).trim();
    if (isPlausibleCommandLine(clean)) return clean;
  }
  return undefined;
}

function firstPathToken(text: string): string | undefined {
  for (const raw of text.split(/\s+/)) {
    const token = raw.replace(/^[`"'([{]+/, "").replace(/[`"')\]}>,.;:!?]+$/, "");
    if (!token) continue;
    if (token.includes("/") || /\.[A-Za-z0-9]{1,8}$/.test(token)) return token;
  }
  return undefined;
}

function extractPath(block: string[]): string | undefined {
  for (const line of block) {
    const clean = stripBoxBorders(line).trim();
    if (!clean) continue;
    if (toolForLine(clean) || isQuestionLine(clean) || isOptionLine(clean) || isChrome(clean)) continue;
    const token = firstPathToken(clean);
    if (token) return token;
  }
  return undefined;
}

function lastSubstantiveLine(block: string[]): string | undefined {
  for (let i = block.length - 1; i >= 0; i--) {
    const clean = stripBoxBorders(block[i]).trim();
    if (!clean) continue;
    if (toolForLine(clean) || isOptionLine(clean) || isChrome(clean) || isBoxBorderLine(block[i])) continue;
    return clean;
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

export function extractAttention(screen: string): SessionAttention | null {
  if (classifyScreen(screen) !== "blocked") return null;

  const lines = withoutTrailingComposer(screen.split("\n"));
  const parsedAnchor = promptAnchorIndex(lines);
  const anchor = parsedAnchor !== -1 ? parsedAnchor : lastNonBlankIndex(lines);
  if (anchor === -1) return null;

  const block = lines.slice(liveBlockStart(lines, anchor));
  const tool = extractTool(block);
  const path = tool === "Edit" || tool === "Write" || tool === "Read" ? extractPath(block) : undefined;
  const command = tool === "Bash" ? extractCommand(block) : path;
  const options = extractOptions(block);

  return {
    tool,
    command,
    options,
    summary: buildSummary(tool, path),
    detail: command ?? lastSubstantiveLine(block),
    capturedAt: Date.now(),
  };
}
