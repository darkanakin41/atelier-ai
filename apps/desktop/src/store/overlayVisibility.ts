import { create } from "zustand";

type State = {
  anyOverlayOpen: boolean;
};

// Every Radix-based overlay in this app (Dialog, Sheet, Popover, ContextMenu, Select,
// AlertDialog) shares the shadcn `data-slot="*-content"` naming convention plus Radix's
// own `data-state="open"` on its content element — matching both catches every one of
// them generically, with no per-overlay wiring needed. sonner's toasts are the one
// non-Radix overlay in the app and need their own leg (`data-sonner-toast`).
const OVERLAY_SELECTOR = '[data-slot$="-content"][data-state="open"], [data-sonner-toast]';

function computeAnyOverlayOpen(): boolean {
  return document.querySelectorAll(OVERLAY_SELECTOR).length > 0;
}

// Native WebView2 child windows (the preview pane) are composited by the OS above all
// regular HTML content, ignoring CSS z-index — any of the overlays above would otherwise
// render invisibly behind a visible preview webview. usePreviewIpc's `visible` prop
// factors this in (see PreviewPaneBody.tsx) so the webview hides itself while any overlay
// is open. One shared observer (not one per preview pane — split layouts can have several)
// tracks this app-wide; see subscribeOverlayObserver.
export const useOverlayVisibility = create<State>(() => ({
  anyOverlayOpen: typeof document === "undefined" ? false : computeAnyOverlayOpen(),
}));

let observer: MutationObserver | undefined;
let refCount = 0;

// Ref-counted so the single MutationObserver starts on the first subscribing
// PreviewPaneBody and tears down once the last one unmounts — mirrors
// createFanoutSubscriber in SessionManager.ts (one native listener, many subscribers).
export function subscribeOverlayObserver(): () => void {
  refCount++;
  if (!observer) {
    // Recompute immediately: after a prior full teardown the store may still hold a
    // stale value (e.g. a toast was open when the last subscriber unmounted) that a
    // MutationObserver — which only reports future mutations — would never correct.
    useOverlayVisibility.setState({ anyOverlayOpen: computeAnyOverlayOpen() });
    observer = new MutationObserver(() => {
      useOverlayVisibility.setState({ anyOverlayOpen: computeAnyOverlayOpen() });
    });
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["data-state"],
      childList: true,
      subtree: true,
    });
  }
  let cancelled = false;
  return () => {
    if (cancelled) return;
    cancelled = true;
    refCount--;
    if (refCount <= 0) {
      observer?.disconnect();
      observer = undefined;
    }
  };
}
