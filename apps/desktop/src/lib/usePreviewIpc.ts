import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribeById } from "./tauriEventSubscription";

let nextPreviewGen = 0;

export function computeBounds(el: HTMLDivElement, paneId: string) {
  const rect = el.getBoundingClientRect();
  // a 0×0 rect means layout hasn't settled yet.
  if (rect.width === 0 || rect.height === 0) return null;
  return { id: paneId, x: rect.left, y: rect.top, w: rect.width, h: rect.height };
}

type PreviewNavigatedPayload = { id: string; url: string; canGoBack: boolean; canGoForward: boolean; gen: number };

export type PreviewNavControls = {
  goBack: () => void;
  goForward: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  currentUrl: string | null;
};

export function usePreviewIpc(
  paneId: string,
  url: string | null,
  visible: boolean,
  panelRef: React.RefObject<HTMLDivElement | null>,
  onError: (msg: string | null) => void,
): PreviewNavControls {
  const genRef = useRef(0);
  const openedRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [currentUrl, setCurrentUrl] = useState<string | null>(null);

  useEffect(() => {
    openedRef.current = false;
    setCanGoBack(false);
    setCanGoForward(false);
    setCurrentUrl(null);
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
      const bounds = computeBounds(el, paneId);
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
            invoke("preview_close", { id: paneId, gen }).catch(() => {});
            return;
          }
          // visible may have flipped in either direction while preview_open was
          // in-flight — reconcile against the value it was actually opened with.
          if (visibleRef.current !== openedVisible) {
            invoke("preview_set_visible", { id: paneId, visible: visibleRef.current, gen }).catch(() => {});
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
      invoke("preview_close", { id: paneId, gen }).catch(() => {});
    };
  }, [paneId, url]);

  useEffect(() => {
    if (!openedRef.current) return;
    // Best-effort show/hide/resize — a stale webview here is already being torn down
    // by effect 1's cleanup, so failures aren't surfaced via onError.
    invoke("preview_set_visible", { id: paneId, visible, gen: genRef.current }).catch(() => {});
    if (!visible) return;
    const el = panelRef.current;
    if (!el) return;
    const bounds = computeBounds(el, paneId);
    if (!bounds) return;
    invoke("preview_resize", { ...bounds, gen: genRef.current }).catch(() => {});
    // refs (panelRef, openedRef via genRef) are intentionally excluded — they aren't reactive
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, paneId]);

  useEffect(() => {
    return subscribeById<PreviewNavigatedPayload>("preview-navigated", paneId, (p) => {
      // Ignore events from a webview that was already replaced by a fast close→reopen
      // of the same id — genRef points at the current session.
      if (p.gen !== genRef.current) return;
      setCanGoBack(p.canGoBack);
      setCanGoForward(p.canGoForward);
      setCurrentUrl(p.url);
    });
  }, [paneId]);

  const navigate = (back: boolean) => {
    if (!openedRef.current) return;
    invoke("preview_navigate", { id: paneId, gen: genRef.current, back }).catch(() => {});
  };
  const goBack = () => navigate(true);
  const goForward = () => navigate(false);

  return { goBack, goForward, canGoBack, canGoForward, currentUrl };
}
