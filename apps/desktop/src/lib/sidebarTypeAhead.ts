// Finds the next row whose name starts with the typed buffer, searching
// strictly after currentIndex and wrapping around to the start. Used by the
// sidebar's roving-tabindex list to jump focus by typed characters (like a
// native <select>).
export function findTypeAheadIndex(names: string[], currentIndex: number, query: string): number {
  const q = query.toLowerCase();
  if (!q) return -1;
  const n = names.length;
  for (let offset = 1; offset <= n; offset++) {
    const idx = (currentIndex + offset + n) % n;
    if (names[idx]?.toLowerCase().startsWith(q)) return idx;
  }
  return -1;
}
