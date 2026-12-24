// The only wording for a blocked agent, on screen and for a screen reader.
export const NEEDS_YOU = "Needs you";

export function blockedSessionLabel(count: number): string {
  return `${count} need${count === 1 ? "s" : ""} you`;
}
