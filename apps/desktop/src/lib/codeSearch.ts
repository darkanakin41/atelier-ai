export type SearchOptions = {
  caseSensitive?: boolean;
  regex?: boolean;
};

// A single occurrence of the query within a line (end-exclusive).
export type Match = {
  line: number;
  start: number;
  end: number;
};

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPattern(query: string, { caseSensitive = false, regex = false }: SearchOptions): RegExp | null {
  const source = regex ? query : escapeRegExp(query);
  try {
    return new RegExp(source, caseSensitive ? "g" : "gi");
  } catch {
    return null;
  }
}

/** Finds every occurrence of `query` across `lines`, in line/position order.
 * Case-insensitive substring matching by default; pass `caseSensitive`/`regex`
 * to change that. An invalid regex pattern yields no matches rather than
 * throwing. */
export function findMatches(lines: string[], query: string, options: SearchOptions = {}): Match[] {
  if (!query) return [];
  const pattern = buildPattern(query, options);
  if (!pattern) return [];

  const matches: Match[] = [];
  lines.forEach((line, i) => {
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(line)) !== null) {
      if (m[0].length === 0) {
        pattern.lastIndex++;
        continue;
      }
      matches.push({ line: i, start: m.index, end: m.index + m[0].length });
    }
  });
  return matches;
}
