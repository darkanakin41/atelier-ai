export function isScrolledNearBottom(el: { scrollTop: number; scrollHeight: number; clientHeight: number }, thresholdPx = 48): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < thresholdPx;
}
