import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";

let nextPreviewGen = 0;

export function computeBounds(el: HTMLDivElement, workspaceId: string) {
  const rect = el.getBoundingClientRect();
  // a 0×0 rect means layout hasn't settled yet.
  if (rect.width === 0 || rect.height === 0) return null;
  return { id: workspaceId, x: rect.left, y: rect.top, w: rect.width, h: rect.height };
}

export function usePreviewIpc(
  workspaceId: string,
  url: string | null,
  visible: boolean,
  panelRef: React.RefObject<HTMLDivElement | null>,
  onError: (msg: string | null) => void,
): void {
  const genRef = useRef(0);
  const openedRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    openedRef.current = false;
    const el = panelRef.current;
    if (!el || !url) return;
    onError(null);
    const gen = ++nextPreviewGen;
    genRef.current = gen;

    let attempted = false;
    let cancelled = false;
    let resizing = false;
    let pendingResize = false;

    const sendBounds = async () => {
      const bounds = computeBounds(el, workspaceId);
      if (!bounds) return;
      try {
        if (!openedRef.current) {
          // Open unconditionally even while hidden — otherwise a preview pane created
          // for a background (invisible) workspace would never open its webview, since
          // this effect never re-runs on a later visibility change (see effect 2).
          if (attempted) return;
          attempted = true;
          const openedVisible = visibleRef.current;
          await invoke("preview_open", { ...bounds, url, gen, visible: openedVisible });
          openedRef.current = true;
          if (cancelled) {
            invoke("preview_close", { id: workspaceId, gen }).catch(() => {});
            return;
          }
          // visible may have flipped in either direction while preview_open was
          // in-flight — reconcile against the value it was actually opened with.
          if (visibleRef.current !== openedVisible) {
            invoke("preview_set_visible", { id: workspaceId, visible: visibleRef.current, gen }).catch(() => {});
          }
          if (!visibleRef.current) return;
          void sendBounds();
        } else {
          if (!visibleRef.current) return;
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

  useEffect(() => {
    if (!openedRef.current) return;
    // Best-effort show/hide/resize — a stale webview here is already being torn down
    // by effect 1's cleanup, so failures aren't surfaced via onError.
    invoke("preview_set_visible", { id: workspaceId, visible, gen: genRef.current }).catch(() => {});
    if (!visible) return;
    const el = panelRef.current;
    if (!el) return;
    const bounds = computeBounds(el, workspaceId);
    if (!bounds) return;
    invoke("preview_resize", { ...bounds, gen: genRef.current }).catch(() => {});
    // refs (panelRef, openedRef via genRef) are intentionally excluded — they aren't reactive
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, workspaceId]);
}
