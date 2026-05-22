import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import tauriTransport from "./SessionManager";
import { PtyStreamer } from "./ptyStreaming";

type Options = {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  workspaceId?: string;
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
    const streamer = new PtyStreamer(sessionId);

    (async () => {
      const term = termRef.current;
      if (!term) return;

      unlistenData = tauriTransport.onData((id, data) => {
        if (id !== sessionId) return;
        term.write(data);
        streamer.forward(data);
      });
      unlistenExit = tauriTransport.onExit((id, exitCode) => {
        if (id !== sessionId) return;
        const code = exitCode ?? 0;
        term.writeln(`\r\n[process exited with code ${code}]`);
        options.onExit?.(code);
        void streamer.close(exitCode);
        tauriTransport.kill(sessionId);
      });

      if (disposed) return;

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
        if (disposed) {
          tauriTransport.kill(sessionId);
          return;
        }
        writeDisposable = term.onData((data) => {
          tauriTransport.write(sessionId, data);
        });
        resizeDisposable = term.onResize(({ rows, cols }) => {
          tauriTransport.resize(sessionId, rows, cols);
        });
        if (options.workspaceId) {
          void streamer.start(options.workspaceId);
        }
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
      void streamer.close(null);
    };
  }, [sessionId]); // command/args/cwd/env intentionally omitted — launch-time only
}
