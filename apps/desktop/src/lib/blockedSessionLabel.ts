// Shared by the header pill and its screen-reader announcement in App.tsx —
// keeping both in one place guarantees the spoken text never drifts from what's
// visibly rendered.
export function blockedSessionLabel(count: number): string {
  return `${count} need${count === 1 ? "s" : ""} you`;
}
