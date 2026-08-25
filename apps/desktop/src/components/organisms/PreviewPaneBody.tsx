import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { AppWindow, ExternalLink, MousePointerClick } from "lucide-react";
import type { BrowserGrabPayload } from "@atelier/shared";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import { GrabConfirmationSheet } from "@/components/organisms/GrabConfirmationSheet";
import { Button } from "@/components/ui/button";
import { type PreviewStatus, usePreviewIpc } from "@/lib/usePreviewIpc";
import { usePreviewSshForward } from "@/lib/usePreviewSshForward";
import { usePreviewGrabMode } from "@/lib/usePreviewGrabMode";
import { usePreviewThumbnail } from "@/lib/usePreviewThumbnail";
import { formatGrabPayloadAsMarkdown } from "@/lib/formatGrabPayloadAsMarkdown";
import { defaultScreenshotFilename } from "@/lib/screenshotFilename";
import { dataUrlToBase64 } from "@/lib/dataUrlBase64";
import { localOrRemote } from "@/lib/workspaceIpc";
import { parseError } from "@/lib/error";
import { ICON_HIT } from "@/lib/iconHit";
import { cn } from "@/lib/utils";
import { SOFT_NEWLINE } from "@/lib/terminalInput";
import { useLastFocusedTerminalPane, useLastFocusedTerminalPaneLabel } from "@/store/workspaces";
import { useSettings } from "@/store/settings";

type Props = {
  paneId: string;
  workspaceId: string;
  folder: string;
  url: string | null;
  detectedUrl: string | null;
  remoteHost?: string;
  // Whether this pane's tab is the one currently showing (#336) — gates the thumbnail
  // poll and the "G" grab shortcut so a backgrounded pane doesn't keep firing CDP
  // round trips or hijack the key while some other tab is focused. Defaults to true so
  // existing callers/tests that don't pass it keep today's always-on behavior.
  isActive?: boolean;
  onOpenUrl: (url: string) => void;
};

const STATUS_LABEL: Record<PreviewStatus, string> = {
  idle: "Idle",
  launching: "Launching…",
  connected: "Connected",
  "crashed-disconnected": "Crashed-disconnected",
};

export function PreviewPaneBody({ paneId, workspaceId, folder, url, detectedUrl, remoteHost, isActive = true, onOpenUrl }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const { resolvedUrl, error: forwardError, dismissError: dismissForwardError } = usePreviewSshForward(paneId, remoteHost, url);
  const [grabSheetOpen, setGrabSheetOpen] = useState(false);
  const previewBrowserPath = useSettings((s) => s.previewBrowserPath);

  const { status, open, navigate, goBack, goForward, reload, canGoBack, canGoForward, currentUrl } = usePreviewIpc(paneId, setError);
  const { armed: grabArmed, toggle: toggleGrabMode, disarm: disarmGrabMode, lastSelection: grabSelection } = usePreviewGrabMode(paneId);
  const thumbnail = usePreviewThumbnail(paneId, isActive, status);
  const grabPageContext = useMemo(
    () => ({ url: currentUrl ?? url ?? "", title: grabSelection?.pageTitle ?? "" }),
    [currentUrl, url, grabSelection],
  );
  const lastFocusedTerminalPane = useLastFocusedTerminalPane(workspaceId);
  const lastFocusedTerminalPaneLabel = useLastFocusedTerminalPaneLabel(workspaceId);

  // Open/re-navigate whenever the resolved (SSH-forward-aware) url changes —
  // mirrors the old bounds-driven effect's open-on-mount behavior, minus bounds.
  // Also re-fires on previewBrowserPath alone so fixing a bad path in Settings retries
  // a failed launch — but only while idle/crashed-disconnected, so an already-connected
  // preview isn't spuriously re-navigated to the same url.
  const prevResolvedUrlRef = useRef<string | null>(null);
  useEffect(() => {
    if (!resolvedUrl) return;
    const urlChanged = prevResolvedUrlRef.current !== resolvedUrl;
    prevResolvedUrlRef.current = resolvedUrl;
    if (status === "idle" || status === "crashed-disconnected") open(resolvedUrl, previewBrowserPath);
    else if (urlChanged) navigate(resolvedUrl, previewBrowserPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedUrl, previewBrowserPath]);

  function handleCopy(payload: BrowserGrabPayload) {
    // Unlike Attach, Copy doesn't hand the grab off to an agent session — it's a
    // lower-commitment, repeatable action, so the sheet stays open in case the user
    // also wants to Attach or Save Screenshot for the same grab.
    // Clearing a stale banner on success is the sheet's call (it may have just raised one about
    // this very payload), so this only reports its own failure.
    writeText(formatGrabPayloadAsMarkdown(payload)).catch((e) => setError(parseError(e)));
  }

  async function handleAttach(payload: BrowserGrabPayload) {
    if (!lastFocusedTerminalPane) {
      setError("No active AI pane to attach to — focus a terminal pane first.");
      return;
    }
    // The agent can only look at the screenshot if it exists as a file it can open, so it
    // is written into the workspace (remotely when the agent runs there) before the
    // markdown that points at it is typed into the PTY.
    let screenshotPath: string | undefined;
    if (payload.screenshot) {
      const relPath = `.atelier/screenshots/${defaultScreenshotFilename(payload.pageContext.url)}`;
      const [cmd, args] = localOrRemote(remoteHost, "write_atelier_binary_file", "remote_write_atelier_binary_file", {
        folder,
        relPath,
        base64Data: dataUrlToBase64(payload.screenshot.dataUrl),
      });
      try {
        screenshotPath = await invoke<string>(cmd, args);
      } catch (e) {
        setError(parseError(e));
        return;
      }
    }
    // Plain "\n" between the formatted markdown's lines would each read as a raw CR to
    // the shell/agent reading the PTY and submit prematurely, one line at a time — SOFT_NEWLINE
    // (Claude Code's own "insert a line break without submitting" sequence) keeps the
    // whole block as one reviewable, unsubmitted piece of input, same as Shift+Enter.
    const markdown = formatGrabPayloadAsMarkdown(payload, screenshotPath).replace(/\n/g, SOFT_NEWLINE);
    // Awaited directly (bypassing SessionManager's fire-and-forget write) so a stale/dead
    // pane id — e.g. its session exited without going through closeSession — surfaces as a
    // visible error instead of the sheet silently closing as if the attach had worked.
    try {
      await invoke("pty_write", { id: lastFocusedTerminalPane, data: markdown });
      setGrabSheetOpen(false);
    } catch (e) {
      setError(parseError(e));
    }
  }

  // Arming and the sheet being open are sequential, not simultaneous — once a selection
  // lands, grab mode disarms itself so the sheet's lifetime doesn't stay coupled to it.
  useEffect(() => {
    if (grabSelection) {
      setGrabSheetOpen(true);
      disarmGrabMode();
    }
  }, [grabSelection, disarmGrabMode]);

  useEffect(() => {
    if (currentUrl !== null && inputRef.current && document.activeElement !== inputRef.current)
      inputRef.current.value = currentUrl;
  }, [currentUrl]);

  const handleNavigate = () => {
    if (inputRef.current) onOpenUrl(inputRef.current.value);
  };

  function handleBringToFront() {
    invoke("preview_bring_to_front", { paneId }).catch((e) => setError(parseError(e)));
  }

  // "G" is Grab's documented shortcut (#336) — scoped to when this pane's tab is
  // actually showing, and skipped while a form field has focus (e.g. this pane's own
  // URL input, or another field elsewhere) so typing the letter "g" doesn't toggle
  // grab mode out from under the user.
  useEffect(() => {
    if (!isActive) return;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isFormField = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
      if (isFormField || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === "g") {
        e.preventDefault();
        toggleGrabMode();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, toggleGrabMode]);

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={goBack}
              disabled={!canGoBack}
              className={cn(ICON_HIT, "text-subtle-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-30")}
              aria-label="Go back"
            >
              <span className="text-micro">‹</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>Back</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={goForward}
              disabled={!canGoForward}
              className={cn(ICON_HIT, "text-subtle-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-30")}
              aria-label="Go forward"
            >
              <span className="text-micro">›</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>Forward</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={reload}
              className={cn(ICON_HIT, "text-subtle-foreground transition-colors hover:text-foreground")}
              aria-label="Reload preview"
            >
              <span className="text-micro">⟳</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>Reload</TooltipContent>
        </Tooltip>
        <input
          key={url ?? ""}
          ref={inputRef}
          id={`preview-url-${paneId}`}
          aria-label="Preview URL"
          defaultValue={url ?? detectedUrl ?? ""}
          placeholder="http://localhost:3000"
          onKeyDown={(e) => { if (e.key === "Enter") handleNavigate(); }}
          className="min-w-0 flex-1 bg-transparent font-mono text-micro text-foreground outline-none placeholder:text-subtle-foreground"
        />
        {resolvedUrl && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => void openUrl(resolvedUrl)}
                className={cn(ICON_HIT, "text-subtle-foreground transition-colors hover:text-foreground")}
                aria-label="Open in default browser"
              >
                <ExternalLink className="size-2.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Open in default browser</TooltipContent>
          </Tooltip>
        )}
        {status === "connected" && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={handleBringToFront}
                className={cn(ICON_HIT, "text-subtle-foreground transition-colors hover:text-foreground")}
                aria-label="Bring window to front"
              >
                <AppWindow className="size-2.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Bring window to front</TooltipContent>
          </Tooltip>
        )}
        {/* The explicit primary action for this tab (#336) — labeled and styled as a
            real button rather than blending into the icon strip, since grabbing an
            element is the reason this control strip exists. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="xs"
              onClick={toggleGrabMode}
              className={cn(grabArmed && "bg-signal-amber text-background hover:bg-signal-amber/85")}
              aria-label={grabArmed ? "Exit grab mode" : "Enter grab mode"}
              aria-pressed={grabArmed}
            >
              <MousePointerClick className="size-2.5" />
              Grab (G)
            </Button>
          </TooltipTrigger>
          <TooltipContent>{grabArmed ? "Exit grab mode (G)" : "Enter grab mode (G)"}</TooltipContent>
        </Tooltip>
        <span className="ml-1 shrink-0 font-mono text-micro uppercase tracking-wider text-subtle-foreground">
          {STATUS_LABEL[status]}
        </span>
      </div>

      {grabSelection && (
        <GrabConfirmationSheet
          open={grabSheetOpen}
          onOpenChange={setGrabSheetOpen}
          selection={grabSelection}
          pageContext={grabPageContext}
          onCopy={handleCopy}
          onAttach={handleAttach}
          attachTargetPtyId={lastFocusedTerminalPane ?? null}
          attachTargetLabel={lastFocusedTerminalPaneLabel ?? null}
          onError={setError}
          error={error}
          onDismissError={() => setError(null)}
        />
      )}

      {detectedUrl !== null && detectedUrl !== url && (
        <InlineBanner tone="success">
          <StatusDot tone="pulse" />
          <TruncatedText
            value={`Dev server detected — ${detectedUrl.replace(/^https?:\/\//, "")}`}
            className="flex-1 font-mono text-micro text-pulse"
          />
          <button
            type="button"
            onClick={() => onOpenUrl(detectedUrl)}
            className="font-mono text-micro text-foreground underline transition-colors hover:text-pulse"
            aria-label={`Open ${detectedUrl}`}
          >
            Open
          </button>
          <button
            type="button"
            onClick={() => void openUrl(detectedUrl)}
            className="font-mono text-micro text-foreground underline transition-colors hover:text-pulse"
            aria-label={`Open ${detectedUrl} in default browser`}
          >
            Open in browser
          </button>
        </InlineBanner>
      )}

      {/* While the grab sheet is open, `error` is shown inside it instead — this banner
          would otherwise sit behind the sheet's fixed, backdrop-blurred overlay. */}
      {(forwardError ?? (grabSheetOpen ? null : error)) !== null && (
        <ErrorBanner
          message={forwardError ?? error!}
          onDismiss={forwardError !== null ? dismissForwardError : () => setError(null)}
        />
      )}

      <div className="flex flex-1 items-center justify-center overflow-hidden px-4 py-2">
        {thumbnail ? (
          <img
            src={thumbnail}
            alt="Last captured frame of the browser window"
            className="max-h-full max-w-full rounded-md border border-border object-contain"
          />
        ) : (
          <p className="text-center font-mono text-micro text-subtle-foreground">
            {status === "connected"
              ? "Waiting for a frame…"
              : "The page renders in a separate browser window — use Grab (G) or Bring window to front to work with it."}
          </p>
        )}
      </div>
    </div>
  );
}
