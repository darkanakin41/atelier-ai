// Per-pane focus registry — replaces the old `focus-terminal:${sessionId}`
// window CustomEvent (WCAG 2.4.3: that event had exactly one listener,
// Terminal.tsx, so refocusing a file/preview pane silently dropped focus to
// <body>). Each pane kind registers its own focus behaviour on mount and
// clears it on unmount; focusActivePane() looks it up by sessionId and falls
// back to the pane wrapper element (tabIndex={-1}, data-pane-focus-wrapper)
// when nothing is registered.
const handlers = new Map<string, () => void>();

export function registerPaneFocus(sessionId: string, handler: () => void): () => void {
  handlers.set(sessionId, handler);
  return () => {
    if (handlers.get(sessionId) === handler) handlers.delete(sessionId);
  };
}

export function paneFocusWrapperSelector(sessionId: string): string {
  return `[data-pane-focus-wrapper="${sessionId}"]`;
}

export function focusActivePane(sessionId: string | undefined): void {
  if (!sessionId) return;
  const handler = handlers.get(sessionId);
  if (handler) {
    handler();
    return;
  }
  document.querySelector<HTMLElement>(paneFocusWrapperSelector(sessionId))?.focus();
}

let panesCovered = false;
let focusOnceUncovered: string | undefined;

/** Focuses the pane, or once nothing covers the panes any more: until then they are inert. */
export function focusPaneOnceUncovered(sessionId: string | undefined): void {
  if (panesCovered) focusOnceUncovered = sessionId;
  else focusActivePane(sessionId);
}

export function setPanesCovered(covered: boolean): void {
  panesCovered = covered;
  if (covered) return;
  const sessionId = focusOnceUncovered;
  focusOnceUncovered = undefined;
  focusActivePane(sessionId);
}
