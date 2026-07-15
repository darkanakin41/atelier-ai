// Returns the indices of lines containing `query` (case-insensitive).
export function findMatchingLines(lines: string[], query: string): number[] {
  if (!query) return [];
  const q = query.toLowerCase();
  const matches: number[] = [];
  lines.forEach((line, i) => {
    if (line.toLowerCase().includes(q)) matches.push(i);
  });
  return matches;
}
