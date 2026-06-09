import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";

type Props = {
  workspaceId: string;
  url: string | null;
  detectedUrl: string | null;
  onOpenUrl: (url: string) => void;
  onClose: () => void;
};

export function PreviewTabBody({ workspaceId, url, detectedUrl, onOpenUrl, onClose }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = panelRef.current;
    if (!el || !url) return;

    let opened = false;

    const sendBounds = async () => {
      const rect = el.getBoundingClientRect();
      const bounds = {
        id: workspaceId,
        x: rect.left,
        y: rect.top,
        w: rect.width,
        h: rect.height,
      };
      try {
        if (!opened) {
          await invoke("preview_open", { ...bounds, url });
          opened = true;
        } else {
          await invoke("preview_resize", bounds);
        }
      } catch {
        // ignore positioning errors
      }
    };

    const ro = new ResizeObserver(sendBounds);
    ro.observe(el);
    sendBounds();

    const onWindowEvent = () => { void sendBounds(); };
    window.addEventListener("resize", onWindowEvent);
    window.addEventListener("scroll", onWindowEvent, true);

    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onWindowEvent);
      window.removeEventListener("scroll", onWindowEvent, true);
      invoke("preview_close", { id: workspaceId }).catch(() => {});
    };
  }, [workspaceId, url]);

  const handleNavigate = () => {
    if (inputRef.current) onOpenUrl(inputRef.current.value);
  };

  return (
    <div className="flex h-full flex-col">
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
          ref={inputRef}
          id={`preview-url-${workspaceId}`}
          aria-label="Preview URL"
          defaultValue={url ?? detectedUrl ?? ""}
          placeholder="http://localhost:3000"
          onKeyDown={(e) => { if (e.key === "Enter") handleNavigate(); }}
          className="min-w-0 flex-1 bg-transparent font-mono text-[9px] text-foreground outline-none placeholder:text-muted-foreground/30"
        />
        <button
          type="button"
          onClick={onClose}
          className="text-muted-foreground/40 transition-colors hover:text-destructive/60"
          title="Close preview"
          aria-label="Close preview"
        >
          <span className="text-[10px]">✕</span>
        </button>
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
        </div>
      )}

      {/* WebView2 anchor — native child webview overlays this div */}
      <div ref={panelRef} className="min-h-0 flex-1" />
    </div>
  );
}
