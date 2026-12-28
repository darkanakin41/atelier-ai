import { useRef } from "react";

/**
 * Radix returns focus only to a dialog's Trigger. For a dialog without one, spread
 * these props on its content: focus goes back to where it was, or to `returnFocus`.
 */
export function useFocusReturn(returnFocus?: () => void) {
  const originRef = useRef<HTMLElement | null>(null);

  return {
    // Reading relatedTarget on every focus-in, not only the first, also covers a
    // dialog opened from a menu: the closing menu gives focus back to its own
    // trigger, and the focus trap then takes it from there.
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      const from = e.relatedTarget;
      if (from instanceof HTMLElement && !e.currentTarget.contains(from)) originRef.current = from;
    },
    onCloseAutoFocus: (e: Event) => {
      e.preventDefault();
      // The confirmed action may have moved focus itself while the dialog closed.
      if (document.activeElement === document.body) (returnFocus ?? (() => originRef.current?.focus()))();
      originRef.current = null;
    },
  };
}
