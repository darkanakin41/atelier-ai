import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { PreviewStatus } from "@/lib/usePreviewIpc";

const POLL_INTERVAL_MS = 3000;

// #336: the browser tab has nothing to look at beyond its control strip — polling a
// last-frame thumbnail via the CDP screenshot capture already used for grab mode gives
// the honest-remote-control direction "something to look at" without a live CDP
// screencast (out of scope here). Only polls while the pane is the active tab and a
// browser window is actually connected, so switching away or a disconnected pane
// doesn't keep firing CDP round trips.
export function usePreviewThumbnail(paneId: string, isActive: boolean, status: PreviewStatus): string | null {
  const [thumbnail, setThumbnail] = useState<string | null>(null);

  useEffect(() => {
    if (!isActive || status !== "connected") {
      setThumbnail(null);
      return;
    }

    let cancelled = false;
    const capture = () => {
      invoke<string | null>("preview_thumbnail", { paneId })
        .then((dataUrl) => {
          if (!cancelled && dataUrl) setThumbnail(dataUrl);
        })
        .catch(() => {});
    };

    capture();
    const interval = setInterval(capture, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [paneId, isActive, status]);

  return thumbnail;
}
