import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";

let nextPreviewGen = 0;

export function usePreviewIpc(
  workspaceId: string,
  url: string | null,
  panelRef: React.RefObject<HTMLDivElement | null>,
  onError: (msg: string | null) => void,
): void {
  useEffect(() => {
    const el = panelRef.current;
    if (!el || !url) return;
    onError(null);
    const gen = ++nextPreviewGen;

    let opened = false;
    let attempted = false;
    let cancelled = false;
    let resizing = false;
    let pendingResize = false;

    const sendBounds = async () => {
      const rect = el.getBoundingClientRect();
      // a 0×0 rect means layout hasn't settled yet.
      if (rect.width === 0 || rect.height === 0) return;
      const bounds = {
        id: workspaceId,
        x: rect.left,
        y: rect.top,
        w: rect.width,
        h: rect.height,
      };
      try {
        if (!opened) {
          if (attempted) return;
          attempted = true;
          await invoke("preview_open", { ...bounds, url, gen });
          opened = true;
          if (cancelled) {
            invoke("preview_close", { id: workspaceId, gen }).catch(() => {});
            return;
          }
          void sendBounds();
        } else {
          if (resizing) {
            pendingResize = true;
            return;
          }
          resizing = true;
          await invoke("preview_resize", { ...bounds, gen });
          resizing = false;
          if (cancelled) return;
          if (pendingResize) {
            pendingResize = false;
            void sendBounds();
          }
        }
      } catch (e) {
        resizing = false;
        if (cancelled) return;
        if (pendingResize) {
          pendingResize = false;
          void sendBounds();
        }
        onError(String(e));
      }
    };

    const ro = new ResizeObserver(sendBounds);
    ro.observe(el);
    sendBounds();

    const onWindowEvent = () => { void sendBounds(); };
    window.addEventListener("resize", onWindowEvent);
    window.addEventListener("scroll", onWindowEvent, true);

    return () => {
      cancelled = true;
      ro.disconnect();
      window.removeEventListener("resize", onWindowEvent);
      window.removeEventListener("scroll", onWindowEvent, true);
      invoke("preview_close", { id: workspaceId, gen }).catch(() => {});
    };
  }, [workspaceId, url]);
}
