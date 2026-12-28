import { stripControlChars, stripPasteMarkers, toSingleLine } from "@/lib/terminalInput";
import type { Project } from "@/store/projects";
import type { Snippet } from "@/store/snippets";

const VARIABLE = /\{\{([\p{L}\p{N}_-]+)\}\}/gu;

export const AUTOMATIC_VARIABLES = ["branch", "folder", "project"];

export const ALL_PROJECTS = "All projects";
export const OPEN_AGENT_FIRST = "Open an agent first.";

export type SnippetPart = { text: string; variable?: boolean };

/** The variables of a snippet, each once, in the order of the text. */
export function snippetVariables(text: string): string[] {
  return [...new Set(Array.from(text.matchAll(VARIABLE), (match) => match[1]))];
}

/** The snippet as `pasteIntoSession` delivers it: one line. A variable without a value shows its name. */
export function fillSnippet(text: string, values: ReadonlyMap<string, string>): SnippetPart[] {
  // With a capture group, split puts the variable names at the odd places.
  const filled = text
    .split(VARIABLE)
    .map((piece, i): SnippetPart => (i % 2 ? { text: values.get(piece) ?? piece, variable: true } : { text: piece }));
  const line = toSingleLine(snippetText(filled));
  const parts = singleLineParts(filled);
  // A paste marker can span two parts, and only the whole text shows it.
  return snippetText(parts) === line ? parts : [{ text: line }];
}

export function snippetText(parts: SnippetPart[]): string {
  return parts.map((part) => part.text).join("");
}

// toSingleLine, but keeping track of which text comes from a variable.
function singleLineParts(parts: SnippetPart[]): SnippetPart[] {
  const lines: SnippetPart[][] = [[]];
  for (const part of parts) {
    part.text.split(/\r\n?|\n/).forEach((piece, i) => {
      if (i > 0) lines.push([]);
      const text = stripControlChars(stripPasteMarkers(piece).replace(/\t/g, " "));
      if (text) lines[lines.length - 1].push({ ...part, text });
    });
  }
  return lines
    .filter((line) => snippetText(line).trim())
    .flatMap((line, i) => (i > 0 ? [{ text: " " }, ...line] : line));
}

/** Undefined for all projects, which is also where the snippets of a deleted project go. */
export function snippetProject(snippet: Snippet, projects: Project[]): Project | undefined {
  return projects.find((project) => project.id === snippet.projectId);
}

/** Most recently used first, then the ones never used, by name. */
export function sortSnippets(snippets: Snippet[]): Snippet[] {
  return [...snippets].sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || a.name.localeCompare(b.name));
}

/** What the palette offers in a project: its own snippets, and those for all projects. */
export function snippetsForProject(
  snippets: Snippet[],
  projects: Project[],
  projectId: string | undefined,
): { own: Snippet[]; shared: Snippet[] } {
  const sorted = sortSnippets(snippets);
  return {
    own: sorted.filter((s) => projectId !== undefined && snippetProject(s, projects)?.id === projectId),
    shared: sorted.filter((s) => !snippetProject(s, projects)),
  };
}
