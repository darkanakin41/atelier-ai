import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import "@xterm/xterm/css/xterm.css";

type Props = {
  sessionId: string;
  command: string;
  args: string[];
  cwd?: string;
  onExit?: () => void;
  /** Return true to intercept the key (prevents PTY forwarding). */
  onShortcut?: (e: KeyboardEvent) => boolean;
};

type PtyDataPayload = { id: string; data: string };
type PtyExitPayload = { id: string };

export function Terminal({ sessionId, command, args, cwd, onExit, onShortcut }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "'Geist Mono', ui-monospace, monospace",
      fontSize: 14,
      theme: {
        background: "#0a0a0a",
        foreground: "#e5e5e5",
      },
    });

    const fitAddon = new FitAddon();
    fitRef.current = fitAddon;
    term.loadAddon(fitAddon);
    term.loadAddon(new WebLinksAddon((_, url) => openUrl(url)));

    try {
      term.loadAddon(new WebglAddon());
    } catch {
      // WebGL unsupported; canvas fallback is fine
    }

    term.open(containerRef.current);
    fitAddon.fit();

    if (onShortcut) {
      term.attachCustomKeyEventHandler((e) => {
        if (e.type === "keydown" && onShortcut(e)) return false;
        return true;
      });
    }

    let unlistenData: UnlistenFn | undefined;
    let unlistenExit: UnlistenFn | undefined;
    let disposed = false;

    (async () => {
      unlistenData = await listen<PtyDataPayload>("pty-data", (event) => {
        if (event.payload.id !== sessionId) return;
        term.write(event.payload.data);
      });
      unlistenExit = await listen<PtyExitPayload>("pty-exit", (event) => {
        if (event.payload.id !== sessionId) return;
        term.writeln("\r\n[process exited]");
        onExit?.();
      });

      if (disposed) return;

      try {
        await invoke("pty_start", {
          args: {
            id: sessionId,
            command,
            args,
            cwd,
            rows: term.rows,
            cols: term.cols,
          },
        });
      } catch (err) {
        term.writeln(`\r\n[failed to start pty: ${String(err)}]`);
      }
    })();

    const writeDisposable = term.onData((data) => {
      invoke("pty_write", { id: sessionId, data }).catch(() => {});
    });

    const resizeDisposable = term.onResize(({ rows, cols }) => {
      invoke("pty_resize", { id: sessionId, rows, cols }).catch(() => {});
    });

    const handleResize = () => fitAddon.fit();
    window.addEventListener("resize", handleResize);

    return () => {
      disposed = true;
      window.removeEventListener("resize", handleResize);
      writeDisposable.dispose();
      resizeDisposable.dispose();
      unlistenData?.();
      unlistenExit?.();
      invoke("pty_kill", { id: sessionId }).catch(() => {});
      term.dispose();
      fitRef.current = null;
    };
  }, [sessionId]);

  return <div ref={containerRef} className="h-full w-full" />;
}
