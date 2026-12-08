// Recency bookkeeping for a fixed-capacity LRU: keys are held most-recently-used
// first, and on overflow the least-recently-used keys past the cap are evicted.
// Used by the WebGL renderer pool (rendererPool.ts).

// Return `order` with `key` moved to the front (most-recently-used first),
// de-duplicated.
export function bumpRecency(order: readonly string[], key: string): string[] {
  return [key, ...order.filter((k) => k !== key)];
}

// Split a most-recently-used-first ordering at `cap`: `kept` is the retained
// prefix, `evicted` the least-recently-used tail beyond the cap (empty within
// cap). Callers dispose whatever side-resource each evicted key owns.
export function evictBeyondCap(
  order: readonly string[],
  cap: number,
): { kept: string[]; evicted: string[] } {
  return { kept: order.slice(0, cap), evicted: order.slice(cap) };
}
