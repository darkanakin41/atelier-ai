import type { ITheme } from "@xterm/xterm";
import type { ISearchOptions } from "@xterm/addon-search";

export type SearchToggles = {
  caseSensitive: boolean;
  regex: boolean;
  wholeWord: boolean;
};

export const DEFAULT_SEARCH_TOGGLES: SearchToggles = { caseSensitive: false, regex: false, wholeWord: false };

export type SearchResults = {
  resultIndex: number;
  resultCount: number;
};

export function isValidSearchQuery(query: string, regex: boolean): boolean {
  if (!regex) return true;
  try {
    new RegExp(query);
    return true;
  } catch {
    return false;
  }
}

export function formatSearchStatus(query: string, regex: boolean, results: SearchResults | null): string {
  if (!query) return "";
  if (!isValidSearchQuery(query, regex)) return "Invalid regex";
  if (!results || results.resultCount === 0) return "No results";
  // resultIndex is -1 when no match is selected yet (or past the highlight limit).
  if (results.resultIndex < 0) return `${results.resultCount} matches`;
  return `${results.resultIndex + 1} / ${results.resultCount}`;
}

// The addon only reports result counts (onDidChangeResults) when decorations
// are enabled, so they're always on. Backgrounds must be #RRGGBB.
export function buildSearchOptions(toggles: SearchToggles, theme: ITheme): ISearchOptions {
  const match = theme.yellow ?? "#facc15";
  const active = theme.cyan ?? "#22d3ee";
  return {
    ...toggles,
    decorations: {
      matchBorder: match,
      matchOverviewRuler: match,
      activeMatchBackground: theme.brightBlack ?? "#525252",
      activeMatchBorder: active,
      activeMatchColorOverviewRuler: active,
    },
  };
}
