export type FuzzyMatch = { score: number; indices: number[] };

const PREFIX_BONUS = 10;
const WORD_BOUNDARY_BONUS = 8;
const CONSECUTIVE_BONUS = 5;

function isWordBoundary(text: string, index: number): boolean {
  if (index === 0) return true;
  const prev = text[index - 1];
  const curr = text[index];
  if (/[\s\-_/.]/.test(prev)) return true;
  return /[a-z]/.test(prev) && /[A-Z]/.test(curr);
}

/** Whether the remaining `lowerQuery` characters (from `queryFrom` on) can still
 * be found in order in `lowerText` starting at `textFrom` — used to check that
 * preferring a later word-boundary match doesn't break the overall match. */
function hasSubsequenceFrom(lowerText: string, lowerQuery: string, textFrom: number, queryFrom: number): boolean {
  let searchFrom = textFrom;
  for (let qi = queryFrom; qi < lowerQuery.length; qi++) {
    const found = lowerText.indexOf(lowerQuery[qi], searchFrom);
    if (found === -1) return false;
    searchFrom = found + 1;
  }
  return true;
}

/** Scores `text` against `query` as a case-insensitive subsequence match,
 * awarding bonuses for prefix, word-boundary, and consecutive-run matches.
 * Returns `null` when `query`'s characters don't all appear, in order, in `text`. */
export function fuzzyMatch(text: string, query: string): FuzzyMatch | null {
  const trimmed = query.trim();
  if (!trimmed) return { score: 0, indices: [] };

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();

  const indices: number[] = [];
  let score = 0;
  let searchFrom = 0;
  let prevMatchIndex = -1;

  for (let qi = 0; qi < lowerQuery.length; qi++) {
    const ch = lowerQuery[qi];
    const leftmost = lowerText.indexOf(ch, searchFrom);
    if (leftmost === -1) return null;

    // Greedy leftmost matching is correct for subsequence *existence*, but a
    // later word-boundary occurrence of the same character usually scores
    // higher and better reflects intent (e.g. "cs" on "claude-server" should
    // prefer the "s" in "server" over the one buried in "classroom"). Only
    // take it when the rest of the query still matches afterward (so this
    // never turns a matchable query into a miss), and never when the
    // leftmost occurrence continues the previous match — that consecutive
    // run is exactly what a literal prefix/substring query should keep.
    const continuesRun = leftmost === prevMatchIndex + 1;
    let chosen = leftmost;
    if (!continuesRun && !isWordBoundary(text, leftmost)) {
      let candidate = lowerText.indexOf(ch, leftmost + 1);
      while (candidate !== -1) {
        if (isWordBoundary(text, candidate) && hasSubsequenceFrom(lowerText, lowerQuery, candidate + 1, qi + 1)) {
          chosen = candidate;
          break;
        }
        candidate = lowerText.indexOf(ch, candidate + 1);
      }
    }

    let charScore = 1;
    if (chosen === 0) charScore += PREFIX_BONUS;
    if (isWordBoundary(text, chosen)) charScore += WORD_BOUNDARY_BONUS;
    if (prevMatchIndex !== -1 && chosen === prevMatchIndex + 1) charScore += CONSECUTIVE_BONUS;

    score += charScore;
    indices.push(chosen);
    prevMatchIndex = chosen;
    searchFrom = chosen + 1;
  }

  return { score, indices };
}
