// The option a listbox key moves to, or null when the key doesn't move.
export function nextOptionIndex(key: string, index: number, count: number): number | null {
  const target =
    key === "ArrowDown" ? index + 1 : key === "ArrowUp" ? index - 1 : key === "Home" ? 0 : key === "End" ? count - 1 : null;
  return target !== null && target >= 0 && target < count ? target : null;
}
