import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { extractPreviewPort, rewritePreviewUrl } from "./previewUrl";

/**
 * Resolves a preview `url` for the WebView2 preview pane: on a local workspace
 * it's a pass-through, on a remote (SSH) workspace it opens an SSH local port
 * forward (`preview_ssh_forward_open`) and rewrites the URL to the forwarded
 * `127.0.0.1:<localPort>` address, since the remote's own `localhost:PORT` is
 * unreachable from this machine's WebView2. The forward is torn down whenever
 * `url`/`remoteHost` change and on unmount.
 *
 * `paneId` scopes the forward's identity — it must match the id used by
 * `usePreviewIpc` for the same pane (`PreviewPaneBody` passes both the same
 * per-pane id) so that two Preview panes in the same remote workspace get
 * independent forwards instead of colliding on `SshForwardMap::reserve`.
 */
export function usePreviewSshForward(
  paneId: string,
  remoteHost: string | undefined,
  url: string | null,
): { resolvedUrl: string | null; error: string | null; dismissError: () => void } {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!remoteHost || !url) {
      setResolvedUrl(url);
      setError(null);
      return;
    }

    const remotePort = extractPreviewPort(url);
    if (remotePort === null) {
      setResolvedUrl(null);
      setError(`Cannot forward "${url}" over SSH — not a localhost dev-server URL`);
      return;
    }

    let cancelled = false;
    setResolvedUrl(null);
    setError(null);

    // Keep the open promise so cleanup can defer close until it settles — closing
    // before open finishes server-side can leak the forward and get the next open
    // rejected by #197's "already open" guard.
    const openSettled = invoke<number>("preview_ssh_forward_open", {
      id: paneId,
      host: remoteHost,
      remotePort,
    })
      .then((localPort) => {
        if (cancelled) return;
        setResolvedUrl(rewritePreviewUrl(url, localPort));
      })
      .catch((e) => {
        if (cancelled) return;
        setError(String(e));
      });

    return () => {
      cancelled = true;
      openSettled.finally(() => {
        invoke("preview_ssh_forward_close", { id: paneId }).catch(() => {});
      });
    };
  }, [paneId, remoteHost, url]);

  return { resolvedUrl, error, dismissError: () => setError(null) };
}
