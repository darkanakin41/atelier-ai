import { useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ExternalLink, MousePointerClick } from "lucide-react";
import type { BrowserGrabPayload } from "@atelier/shared";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { GrabConfirmationSheet } from "@/components/organisms/GrabConfirmationSheet";
import { usePreviewIpc } from "@/lib/usePreviewIpc";
import { usePreviewSshForward } from "@/lib/usePreviewSshForward";
import { usePreviewGrabMode } from "@/lib/usePreviewGrabMode";
import { formatGrabPayloadAsMarkdown } from "@/lib/formatGrabPayloadAsMarkdown";
import { parseError } from "@/lib/error";
import { SOFT_NEWLINE } from "@/lib/terminalInput";
import tauriTransport from "@/lib/SessionManager";
import { useLastFocusedTerminalPane } from "@/store/workspaces";

type Props = {
  paneId: string;
  workspaceId: string;
  url: string | null;
  detectedUrl: string | null;
  visible: boolean;
  remoteHost?: string;
  onOpenUrl: (url: string) => void;
};

export function PreviewPaneBody({ paneId, workspaceId, url, detectedUrl, visible, remoteHost, onOpenUrl }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const { resolvedUrl, error: forwardError, dismissError: dismissForwardError } = usePreviewSshForward(paneId, remoteHost, url);

  const { goBack, goForward, canGoBack, canGoForward, currentUrl } = usePreviewIpc(
    paneId,
    resolvedUrl,
    visible,
    panelRef,
    setError,
  );
  const { armed: grabArmed, toggle: toggleGrabMode, lastSelection: grabSelection } = usePreviewGrabMode(paneId);
  const [grabSheetOpen, setGrabSheetOpen] = useState(false);
  const grabPageContext = useMemo(() => ({ url: currentUrl ?? url ?? "", title: "" }), [currentUrl, url]);
  const lastFocusedTerminalPane = useLastFocusedTerminalPane(workspaceId);

  function handleCopy(payload: BrowserGrabPayload) {
    // Unlike Attach, Copy doesn't hand the grab off to an agent session — it's a
    // lower-commitment, repeatable action, so the sheet stays open in case the user
    // also wants to Attach or Save Screenshot for the same grab.
    writeText(formatGrabPayloadAsMarkdown(payload))
      .then(() => setError(null))
      .catch((e) => setError(parseError(e)));
  }

  function handleAttach(payload: BrowserGrabPayload) {
    if (!lastFocusedTerminalPane) {
      setError("No active AI pane to attach to — focus a terminal pane first.");
      return;
    }
    // Plain "\n" between the formatted markdown's lines would each read as a raw CR to
    // the shell/agent reading the PTY and submit prematurely, one line at a time — SOFT_NEWLINE
    // (Claude Code's own "insert a line break without submitting" sequence) keeps the
    // whole block as one reviewable, unsubmitted piece of input, same as Shift+Enter.
    const markdown = formatGrabPayloadAsMarkdown(payload).replace(/\n/g, SOFT_NEWLINE);
    tauriTransport.write(lastFocusedTerminalPane, markdown);
    setError(null);
    setGrabSheetOpen(false);
  }

  useEffect(() => {
    if (grabSelection) setGrabSheetOpen(true);
  }, [grabSelection]);

  useEffect(() => {
    if (currentUrl !== null && inputRef.current && document.activeElement !== inputRef.current)
      inputRef.current.value = currentUrl;
  }, [currentUrl]);

  const handleNavigate = () => {
    if (inputRef.current) onOpenUrl(inputRef.current.value);
  };

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
        <button
          type="button"
          onClick={goBack}
          disabled={!canGoBack}
          className="text-muted-foreground/40 transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
          title="Back"
          aria-label="Go back"
        >
          <span className="text-[10px]">‹</span>
        </button>
        <button
          type="button"
          onClick={goForward}
          disabled={!canGoForward}
          className="text-muted-foreground/40 transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
          title="Forward"
          aria-label="Go forward"
        >
          <span className="text-[10px]">›</span>
        </button>
        <button
          type="button"
          onClick={handleNavigate}
          className="text-muted-foreground/40 transition-colors hover:text-foreground"
          title="Reload"
          aria-label="Reload preview"
        >
          <span className="text-[10px]">⟳</span>
        </button>
        <input
          key={url ?? ""}
          ref={inputRef}
          id={`preview-url-${paneId}`}
          aria-label="Preview URL"
          defaultValue={url ?? detectedUrl ?? ""}
          placeholder="http://localhost:3000"
          onKeyDown={(e) => { if (e.key === "Enter") handleNavigate(); }}
          className="min-w-0 flex-1 bg-transparent font-mono text-[9px] text-foreground outline-none placeholder:text-muted-foreground/30"
        />
        {resolvedUrl && (
          <button
            type="button"
            onClick={() => void openUrl(resolvedUrl)}
            className="text-muted-foreground/40 transition-colors hover:text-foreground"
            title="Open in default browser"
            aria-label="Open in default browser"
          >
            <ExternalLink className="size-2.5" />
          </button>
        )}
        <button
          type="button"
          onClick={toggleGrabMode}
          className={`transition-colors ${grabArmed ? "text-orange-400 hover:text-orange-300" : "text-muted-foreground/40 hover:text-foreground"}`}
          title={grabArmed ? "Exit grab mode" : "Enter grab mode"}
          aria-label={grabArmed ? "Exit grab mode" : "Enter grab mode"}
          aria-pressed={grabArmed}
        >
          <MousePointerClick className="size-2.5" />
        </button>
      </div>

      {grabArmed && grabSelection && (
        <GrabConfirmationSheet
          open={grabSheetOpen}
          onOpenChange={setGrabSheetOpen}
          selection={grabSelection}
          pageContext={grabPageContext}
          onCopy={handleCopy}
          onAttach={handleAttach}
          onError={setError}
        />
      )}

      {detectedUrl !== null && detectedUrl !== url && (
        <div className="flex shrink-0 items-center gap-2 border-b border-green-900/40 bg-green-950/30 px-2 py-1">
          <span
            className="size-1.5 shrink-0 rounded-full bg-green-400"
            style={{ boxShadow: "0 0 4px #4ade80" }}
          />
          <span className="flex-1 truncate font-mono text-[9px] text-green-400">
            Dev server detected — {detectedUrl.replace(/^https?:\/\//, "")}
          </span>
          <button
            type="button"
            onClick={() => onOpenUrl(detectedUrl)}
            className="font-mono text-[9px] text-green-300 underline hover:text-green-100"
            aria-label={`Open ${detectedUrl}`}
          >
            Open
          </button>
          <button
            type="button"
            onClick={() => void openUrl(detectedUrl)}
            className="font-mono text-[9px] text-green-300 underline hover:text-green-100"
            aria-label={`Open ${detectedUrl} in default browser`}
          >
            Open in browser
          </button>
        </div>
      )}

      {(forwardError ?? error) !== null && (
        <ErrorBanner
          message={forwardError ?? error!}
          onDismiss={forwardError !== null ? dismissForwardError : () => setError(null)}
        />
      )}

      {/* WebView2 anchor — native child webview overlays this div */}
      <div ref={panelRef} className="min-h-0 flex-1" />
    </div>
  );
}
