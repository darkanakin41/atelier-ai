import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import "@xterm/xterm/css/xterm.css";

type Props = {
  command: string;
  args: string[];
  cwd: string;
};

type PtyStartArgs = {
  command: string;
  args: string[];
  cwd?: string;
  rows: number;
  cols: number;
};

export function Terminal({ command, args, cwd }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);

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
    term.loadAddon(fitAddon);

    try {
      term.loadAddon(new WebglAddon());
    } catch {
      // WebGL unsupported; canvas fallback is fine
    }

    term.open(containerRef.current);
    fitAddon.fit();

    let unlistenData: UnlistenFn | undefined;
    let unlistenExit: UnlistenFn | undefined;
    let disposed = false;

    (async () => {
      unlistenData = await listen<string>("pty-data", (event) => {
        term.write(event.payload);
      });
      unlistenExit = await listen("pty-exit", () => {
        term.writeln("\r\n[process exited]");
      });

      if (disposed) return;

      const startArgs: PtyStartArgs = {
        command,
        args,
        cwd,
        rows: term.rows,
        cols: term.cols,
      };

      try {
        await invoke("pty_start", { args: startArgs });
      } catch (err) {
        term.writeln(`\r\n[failed to start pty: ${String(err)}]`);
      }
    })();

    const writeDisposable = term.onData((data) => {
      invoke("pty_write", { data }).catch(() => {});
    });

    const resizeDisposable = term.onResize(({ rows, cols }) => {
      invoke("pty_resize", { rows, cols }).catch(() => {});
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
      invoke("pty_kill").catch(() => {});
      term.dispose();
    };
  }, [command, args, cwd]);

  return <div ref={containerRef} className="h-full w-full" />;
}
