import { useEffect, useLayoutEffect, useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

// window.addEventListener("focus") is unreliable in WebView2 — use the Tauri API instead.
export function useWindowFocusChanged(onFocusChange: (focused: boolean) => void): void {
  const handlerRef = useRef(onFocusChange);
  // Assigned in a layout effect rather than during render — a render that's
  // started and then discarded (interrupted, or a tree that never commits)
  // must not leave the ref holding a handler from that abandoned render.
  useLayoutEffect(() => {
    handlerRef.current = onFocusChange;
  });

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWindow()
      .onFocusChanged(({ payload }) => handlerRef.current(payload))
      .then((fn) => {
        // Cleanup may run before this registration promise resolves; invoke the
        // freshly-resolved unlisten immediately so no listener leaks.
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
