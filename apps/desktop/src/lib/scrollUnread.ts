const OVERLAP_PX = 32;

/**
 * Brings the next unread part of `target` into `viewport`, one screen at a time.
 * Returns false when there was nothing left to show: the end is on screen.
 */
export function scrollUnread(target: HTMLElement, viewport: HTMLElement): boolean {
  const { bottom } = target.getBoundingClientRect();
  const view = viewport.getBoundingClientRect();
  // 2px absorbs fractional layout at the last scroll position.
  if (bottom > view.bottom + 2) {
    viewport.scrollBy({ top: Math.max(view.height - OVERLAP_PX, OVERLAP_PX) });
    return true;
  }
  if (bottom < view.top) {
    target.scrollIntoView({ block: "start" });
    return true;
  }
  return false;
}
