import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import tauriTransport from "./SessionManager";
import { PtyStreamer } from "./ptyStreaming";
import { isWaitingForInput, isIdlePrompt } from "./claudePatterns";
import type { SessionEvent } from "./sessionStatus";

const QUIESCENCE_MS = 1200;

type Options = {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  workspaceId?: string;
  onExit?: (code: number) => void;
  onEvent?: (event: SessionEvent) => void;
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
    let quiescenceTimer: ReturnType<typeof setTimeout> | undefined;
    const streamer = new PtyStreamer(crypto.randomUUID());

    (async () => {
      const term = termRef.current;
      if (!term) return;

      let started = false;
      let lastInteractAt = 0;
      let settled = false; // true after we emitted 'blocked' or 'done'
      const INTERACT_COOLDOWN_MS = 3000;

      const armQuiescence = () => {
        if (quiescenceTimer) clearTimeout(quiescenceTimer);
        quiescenceTimer = setTimeout(() => {
          options.onEvent?.("done");
          settled = true;
        }, QUIESCENCE_MS);
      };

      unlistenData = tauriTransport.onData((id, data) => {
        if (id !== sessionId) return;
        term.write(data);
        streamer.forward(data);

        if (isIdlePrompt(data)) {
          if (quiescenceTimer) clearTimeout(quiescenceTimer);
          options.onEvent?.("done");
          settled = true;
          return;
        }
        if (isWaitingForInput(data) && Date.now() - lastInteractAt > INTERACT_COOLDOWN_MS) {
          if (quiescenceTimer) clearTimeout(quiescenceTimer);
          options.onEvent?.("blocked");
          settled = true;
          return;
        }
        // Ordinary working output: re-enter 'working' if we had settled, then re-arm.
        if (settled) {
          options.onEvent?.("started");
          settled = false;
        }
        armQuiescence();
      });
      unlistenExit = tauriTransport.onExit((id, exitCode) => {
        if (id !== sessionId || !started) return;
        if (quiescenceTimer) clearTimeout(quiescenceTimer);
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
        if (disposed) return;
        started = true;
        writeDisposable = term.onData((data) => {
          tauriTransport.write(sessionId, data);
          if (data === "\r" || data === "\r\n") {
            lastInteractAt = Date.now();
            settled = false;
            options.onEvent?.("submitted");
            armQuiescence();
          } else {
            lastInteractAt = Date.now();
          }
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
      if (quiescenceTimer) clearTimeout(quiescenceTimer);
      writeDisposable?.dispose();
      resizeDisposable?.dispose();
      unlistenData?.();
      unlistenExit?.();
      tauriTransport.kill(sessionId);
      void streamer.close(null);
    };
  }, [sessionId]); // command/args/cwd/env intentionally omitted — launch-time only
}
