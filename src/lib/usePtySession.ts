import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

type PtyDataPayload = { id: string; data: string };
type PtyExitPayload = { id: string; exit_code: number | null };

type Options = {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  onExit?: (code: number) => void;
};

export function usePtySession(
  sessionId: string,
  termRef: RefObject<XTerm | null>,
  options: Options,
) {
  useEffect(() => {
    let disposed = false;
    let unlistenData: UnlistenFn | undefined;
    let unlistenExit: UnlistenFn | undefined;
    let writeDisposable: { dispose: () => void } | undefined;
    let resizeDisposable: { dispose: () => void } | undefined;

    (async () => {
      const term = termRef.current;
      if (!term) return;

      unlistenData = await listen<PtyDataPayload>("pty-data", (event) => {
        if (event.payload.id !== sessionId) return;
        term.write(event.payload.data);
      });
      unlistenExit = await listen<PtyExitPayload>("pty-exit", (event) => {
        if (event.payload.id !== sessionId) return;
        const code = event.payload.exit_code ?? 0;
        term.writeln(`\r\n[process exited with code ${code}]`);
        options.onExit?.(code);
      });

      if (disposed) return;

      writeDisposable = term.onData((data) => {
        invoke("pty_write", { id: sessionId, data }).catch(() => {});
      });
      resizeDisposable = term.onResize(({ rows, cols }) => {
        invoke("pty_resize", { id: sessionId, rows, cols }).catch(() => {});
      });

      try {
        await invoke("pty_start", {
          args: {
            id: sessionId,
            command: options.command,
            args: options.args,
            cwd: options.cwd,
            env: options.env ?? {},
            rows: term.rows,
            cols: term.cols,
          },
        });
      } catch (err) {
        term.writeln(`\r\n[failed to start pty: ${String(err)}]`);
      }
    })();

    return () => {
      disposed = true;
      writeDisposable?.dispose();
      resizeDisposable?.dispose();
      unlistenData?.();
      unlistenExit?.();
      invoke("pty_kill", { id: sessionId }).catch(() => {});
    };
  }, [sessionId]); // command/args/cwd/env intentionally omitted — launch-time only
}
