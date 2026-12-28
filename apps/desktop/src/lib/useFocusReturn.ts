import { useRef } from "react";

/**
 * Radix returns focus only to a dialog's Trigger. For a dialog without one, spread
 * these props on its content: focus goes back to where it was, or to `fallback` when
 * that is gone.
 */
export function useFocusReturn(fallback?: () => void) {
  const originRef = useRef<HTMLElement | null>(null);

  return {
    // Reading relatedTarget on every focus-in, not only the first, also covers a
    // dialog opened from a menu: the closing menu gives focus back to its own
    // trigger, and the focus trap then takes it from there.
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      const from = e.relatedTarget;
      if (from instanceof HTMLElement && from !== document.body && !e.currentTarget.contains(from)) originRef.current = from;
    },
    onCloseAutoFocus: (e: Event) => {
      e.preventDefault();
      // The confirmed action may have moved focus itself while the dialog closed.
      if (document.activeElement === document.body) {
        if (originRef.current?.isConnected) originRef.current.focus();
        else fallback?.();
      }
      originRef.current = null;
    },
  };
}
