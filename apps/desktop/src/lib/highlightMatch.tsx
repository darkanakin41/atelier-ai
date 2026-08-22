import type { ReactNode } from "react";

/** Wraps each matched character index of `text` in a primary-accent-colored
 * span, grouping adjacent indices into a single span, for highlighting
 * command palette fuzzy-search matches. */
export function highlightMatch(text: string, indices: number[]): ReactNode {
  if (indices.length === 0) return text;

  const sorted = [...indices].sort((a, b) => a - b);
  const parts: ReactNode[] = [];
  let cursor = 0;
  let i = 0;

  while (i < sorted.length) {
    const start = sorted[i];
    let end = start;
    while (i + 1 < sorted.length && sorted[i + 1] === end + 1) {
      end++;
      i++;
    }

    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      <span key={start} style={{ color: "var(--primary)" }}>
        {text.slice(start, end + 1)}
      </span>,
    );
    cursor = end + 1;
    i++;
  }

  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}
