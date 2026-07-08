const MAX_TITLE_LENGTH = 60;

/**
 * Derives a display-ready pane title from a Claude transcript's first user
 * message: collapses whitespace, trims, and truncates with an ellipsis.
 * Returns undefined for blank input so callers can skip applying it.
 */
export function deriveSessionTitle(rawMessage: string): string | undefined {
  const flattened = rawMessage.replace(/\s+/g, " ").trim();
  if (!flattened) return undefined;
  const codePoints = Array.from(flattened);
  return codePoints.length > MAX_TITLE_LENGTH
    ? `${codePoints.slice(0, MAX_TITLE_LENGTH - 1).join("").trimEnd()}…`
    : flattened;
}
