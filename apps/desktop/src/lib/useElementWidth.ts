import { useEffect, useState } from "react";

// null until the first ResizeObserver callback fires, so callers can tell
// "not measured yet" apart from "measured as 0".
//
// A callback ref (not useRef) so the observer re-attaches whenever the
// element itself changes — a conditionally-rendered element (e.g. behind a
// loading state) may not exist yet on first mount, and a plain useRef +
// mount-only effect would never observe it once it does appear.
export function useElementWidth<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState<number | null>(null);

  useEffect(() => {
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      setWidth(entries[0].contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);

  return [setEl, width] as const;
}
