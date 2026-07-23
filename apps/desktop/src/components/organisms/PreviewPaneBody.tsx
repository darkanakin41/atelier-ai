import { useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink } from "lucide-react";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { usePreviewIpc } from "@/lib/usePreviewIpc";
import { usePreviewSshForward } from "@/lib/usePreviewSshForward";

type Props = {
  workspaceId: string;
  url: string | null;
  detectedUrl: string | null;
  visible: boolean;
  remoteHost?: string;
  onOpenUrl: (url: string) => void;
};

export function PreviewPaneBody({ workspaceId, url, detectedUrl, visible, remoteHost, onOpenUrl }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const { resolvedUrl, error: forwardError, dismissError: dismissForwardError } = usePreviewSshForward(workspaceId, remoteHost, url);

  usePreviewIpc(workspaceId, resolvedUrl, visible, panelRef, setError);

  const handleNavigate = () => {
    if (inputRef.current) onOpenUrl(inputRef.current.value);
  };

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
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
          id={`preview-url-${workspaceId}`}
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
      </div>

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
