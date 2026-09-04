import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribeByPaneId } from "./tauriEventSubscription";

export type PreviewStatus = "idle" | "launching" | "connected" | "crashed-disconnected";

export function previewBringToFront(paneId: string): Promise<void> {
  return invoke("preview_bring_to_front", { paneId });
}

type PreviewNavigatedPayload = { paneId: string; url: string; canGoBack: boolean; canGoForward: boolean };
type PreviewClosedPayload = { paneId: string };
type PreviewCrashedPayload = { paneId: string };

export type PreviewControls = {
  status: PreviewStatus;
  open: (url: string, browserPath?: string) => void;
  navigate: (url: string, browserPath?: string) => void;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  currentUrl: string | null;
};

// CDP-driven preview (#224): no bounds/ResizeObserver/visibility wiring — the
// preview is a floating OS window the user positions themselves, not a
// bounds-synced child surface. `browserPath` is read by the caller (PreviewPaneBody,
// via useSettings) and threaded through open(); undefined means "let Rust
// auto-detect Edge".
export function usePreviewIpc(paneId: string, onError: (msg: string | null) => void): PreviewControls {
  const [status, setStatus] = useState<PreviewStatus>("idle");
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [currentUrl, setCurrentUrl] = useState<string | null>(null);
  const openedRef = useRef(false);
  const launchingRef = useRef(false);
  const unmountedRef = useRef(false);
  const pendingUrlRef = useRef<{ url: string; browserPath?: string } | null>(null);

  const resetNavState = useCallback((nextStatus: PreviewStatus) => {
    openedRef.current = false;
    setCanGoBack(false);
    setCanGoForward(false);
    setStatus(nextStatus);
  }, []);

  const open = useCallback((url: string, browserPath?: string) => {
    // A launch already in flight will resolve into "connected" or
    // "crashed-disconnected" on its own; firing a second preview_open for the
    // same pane_id while the first is still pending would orphan the first
    // browser window (#224). Remember the latest requested URL instead of
    // dropping it, and apply it once the in-flight launch resolves.
    if (launchingRef.current) {
      pendingUrlRef.current = { url, browserPath };
      return;
    }
    launchingRef.current = true;
    onError(null);
    setStatus("launching");
    invoke("preview_open", { paneId, url, browserPath })
      .then(() => {
        // The component unmounted while this launch was in flight. Rust has now
        // inserted a PreviewEntry and spawned a real floating window that nothing
        // else owns, so close it here rather than touching dead component state (#224).
        if (unmountedRef.current) {
          invoke("preview_close", { paneId }).catch(() => {});
          return;
        }
        openedRef.current = true;
        setStatus("connected");
        setCurrentUrl(url);
        const pending = pendingUrlRef.current;
        pendingUrlRef.current = null;
        if (pending && pending.url !== url) {
          invoke("preview_navigate", { paneId, url: pending.url }).catch((e) => onError(String(e)));
          setCurrentUrl(pending.url);
        }
      })
      .catch((e) => {
        pendingUrlRef.current = null;
        if (unmountedRef.current) return;
        setStatus("crashed-disconnected");
        onError(String(e));
      })
      .finally(() => {
        launchingRef.current = false;
      });
  }, [paneId, onError]);

  const navigate = useCallback((url: string, browserPath?: string) => {
    if (!openedRef.current) { open(url, browserPath); return; }
    invoke("preview_navigate", { paneId, url }).catch((e) => onError(String(e)));
  }, [paneId, open, onError]);

  const goBack = useCallback(() => {
    if (!openedRef.current) return;
    invoke("preview_back", { paneId }).catch(() => {});
  }, [paneId]);

  const goForward = useCallback(() => {
    if (!openedRef.current) return;
    invoke("preview_forward", { paneId }).catch(() => {});
  }, [paneId]);

  const reload = useCallback(() => {
    if (!openedRef.current) return;
    invoke("preview_reload", { paneId }).catch(() => {});
  }, [paneId]);

  useEffect(() => {
    return subscribeByPaneId<PreviewNavigatedPayload>("preview-navigated", paneId, (p) => {
      setCanGoBack(p.canGoBack);
      setCanGoForward(p.canGoForward);
      setCurrentUrl(p.url);
    });
  }, [paneId]);

  useEffect(() => {
    // The user manually closed the floating window (Target.targetDestroyed) — not
    // an error state, just "closed"; reopening creates a fresh target (#224 §6).
    return subscribeByPaneId<PreviewClosedPayload>("preview-closed", paneId, () => {
      resetNavState("idle");
    });
  }, [paneId, resetNavState]);

  useEffect(() => {
    // The browser process died after a successful connect (post-connection crash),
    // distinct from a user-initiated close — surface it as crashed-disconnected
    // rather than resetting to idle. No live connection remains, so clear nav state.
    return subscribeByPaneId<PreviewCrashedPayload>("preview-crashed", paneId, () => {
      resetNavState("crashed-disconnected");
    });
  }, [paneId, resetNavState]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (openedRef.current) invoke("preview_close", { paneId }).catch(() => {});
    };
  }, [paneId]);

  return { status, open, navigate, goBack, goForward, reload, canGoBack, canGoForward, currentUrl };
}
