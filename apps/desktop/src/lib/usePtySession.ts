import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import tauriTransport from "./SessionManager";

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
    let unlistenData: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    let writeDisposable: { dispose: () => void } | undefined;
    let resizeDisposable: { dispose: () => void } | undefined;

    (async () => {
      const term = termRef.current;
      if (!term) return;

      unlistenData = tauriTransport.onData((id, data) => {
        if (id !== sessionId) return;
        term.write(data);
      });
      unlistenExit = tauriTransport.onExit((id, exitCode) => {
        if (id !== sessionId) return;
        const code = exitCode ?? 0;
        term.writeln(`\r\n[process exited with code ${code}]`);
        options.onExit?.(code);
      });

      if (disposed) return;

      writeDisposable = term.onData((data) => {
        tauriTransport.write(sessionId, data);
      });
      resizeDisposable = term.onResize(({ rows, cols }) => {
        tauriTransport.resize(sessionId, rows, cols);
      });

      try {
        await tauriTransport.start({
          id: sessionId,
          command: options.command,
          args: options.args,
          cwd: options.cwd,
          env: options.env ?? {},
          rows: term.rows,
          cols: term.cols,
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
      tauriTransport.kill(sessionId);
    };
  }, [sessionId]); // command/args/cwd/env intentionally omitted — launch-time only
}
