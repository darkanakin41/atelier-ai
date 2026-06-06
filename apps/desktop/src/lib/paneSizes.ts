// Pane size ratios are fractions in (0, 1) that sum to 1, held in an array
// parallel to a layout's `sessions`. They are positional (not keyed by
// sessionId) so they survive the id-regenerating `rehydrate` on restart.

export function equalSizes(count: number): number[] {
  if (count <= 0) return [];
  return Array.from({ length: count }, () => 1 / count);
}

// Coerce a possibly-missing or stale array to exactly `count` fractions summing
// to 1. Used on rehydrate and wherever `sizes` and `sessions` could diverge.
export function normalize(sizes: number[] | undefined, count: number): number[] {
  if (count <= 0) return [];
  if (!sizes || sizes.length !== count) return equalSizes(count);
  // Floor anything that isn't a finite positive (NaN/Infinity/≤0 from a corrupted
  // persisted file) to 0 so it can't poison the sum into NaN/Infinity downstream.
  const clamped = sizes.map((s) => (Number.isFinite(s) && s > 0 ? s : 0));
  const sum = clamped.reduce((a, b) => a + b, 0);
  if (sum <= 0) return equalSizes(count);
  return clamped.map((s) => s / sum);
}

// Add a pane: it takes an equal 1/(n+1) share and the existing panes are scaled
// down to keep the sum at 1.
export function appendSize(sizes: number[]): number[] {
  const n = sizes.length;
  if (n === 0) return [1];
  const scale = n / (n + 1);
  return [...sizes.map((s) => s * scale), 1 / (n + 1)];
}

// Remove the pane at `index` and renormalize the remainder to sum 1.
export function removeSize(sizes: number[], index: number): number[] {
  const rest = sizes.filter((_, i) => i !== index);
  return normalize(rest, rest.length);
}

// Move space between panes `index` and `index + 1` by `deltaFraction` (positive
// grows `index`), clamping so neither pane drops below `minFraction`. The pair's
// combined size is invariant, so the overall sum stays 1. No-op when `index` has
// no right neighbour.
export function resizeAt(
  sizes: number[],
  index: number,
  deltaFraction: number,
  minFraction: number,
): number[] {
  if (index < 0 || index >= sizes.length - 1) return sizes;
  const pair = sizes[index] + sizes[index + 1];
  // Both panes can only honour the minimum if the pair is at least twice it;
  // otherwise split the pair evenly as the best available clamp.
  const lo = Math.min(minFraction, pair / 2);
  const hi = pair - lo;
  const nextA = Math.max(lo, Math.min(hi, sizes[index] + deltaFraction));
  const next = sizes.slice();
  next[index] = nextA;
  next[index + 1] = pair - nextA;
  return next;
}
