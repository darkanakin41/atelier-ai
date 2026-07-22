import type { ReactNode } from "react";

/** Wraps the first case-insensitive occurrence of `query` in `text` with an
 * primary-accent-colored span, for highlighting command palette search matches. * */
export function highlightMatch(text: string, query: string): ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;

  const index = text.toLowerCase().indexOf(trimmed.toLowerCase());
  if (index === -1) return text;

  const before = text.slice(0, index);
  const match = text.slice(index, index + trimmed.length);
  const after = text.slice(index + trimmed.length);

  return (
    <>
      {before}
      <span style={{ color: "var(--primary)" }}>{match}</span>
      {after}
    </>
  );
}
