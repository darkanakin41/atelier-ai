import { useLayoutEffect, useRef } from "react";

/**
 * Holds the keyboard focus on an element whose focused button goes away with the state it was for.
 * A removed button sends no blur, so the flag still tells that the focus was lost with it.
 */
export function useKeepFocusWithin<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const hasFocus = useRef(false);
  useLayoutEffect(() => {
    if (hasFocus.current && document.activeElement === document.body) ref.current?.focus();
  });
  return {
    ref,
    tabIndex: -1,
    onFocus: () => { hasFocus.current = true; },
    onBlur: () => { hasFocus.current = false; },
  };
}
