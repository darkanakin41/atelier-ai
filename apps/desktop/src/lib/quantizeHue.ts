// 12 hues, evenly spaced 30° apart starting at 0 — none fall in [10, 25], the
// crimson brand accent's range, so a generated hue never collides with it by
// construction (no explicit skip/retry needed). Shared by nameHue.ts and
// ticketColors.ts, the two hash-to-hue generators in this app (#392).
const HUE_COUNT = 12;
const HUE_STEP = 360 / HUE_COUNT;

export function quantizeHue(hash: number): number {
  return (Math.abs(hash) % HUE_COUNT) * HUE_STEP;
}
