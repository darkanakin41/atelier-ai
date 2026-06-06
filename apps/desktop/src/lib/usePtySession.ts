import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import tauriTransport from "./SessionManager";
import { PtyStreamer } from "./ptyStreaming";
import { classifyScreen } from "./classifyScreen";
import type { SessionEvent } from "./sessionStatus";

// Reclassify shortly after output settles. The screen itself reports whether
// the agent is still working (interrupt chrome / spinner / "still running"), so
// a brief, responsive debounce is safe — unlike chunk scraping, a pause no
// longer implies "done" while working chrome is on screen.
const CLASSIFY_DEBOUNCE_MS = 250;

type Options = {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  workspaceId?: string;
  onExit?: (code: number) => void;
  onEvent?: (event: SessionEvent) => void;
};

function readScreen(term: XTerm): string {
  const buf = term.buffer.active;
  const start = buf.baseY;
  const lines: string[] = [];
  for (let i = start; i < start + term.rows; i++) {
    lines.push(buf.getLine(i)?.translateToString(true) ?? "");
  }
  return lines.join("\n");
}

export function usePtySession(
  sessionId: string,
  termRef: RefObject<XTerm | null>,
  options: Options,
) {
  useEffect(() => {
    let disposed = false;
    let unlistenExit: (() => void) | undefined;
    let writeDisposable: { dispose: () => void } | undefined;
    let resizeDisposable: { dispose: () => void } | undefined;
    let classifyTimer: ReturnType<typeof setTimeout> | undefined;
    const streamer = new PtyStreamer(crypto.randomUUID());

    (async () => {
      const term = termRef.current;
      if (!term) return;

      let started = false;
      let lastEmitted: "working" | "blocked" | "done" | undefined;

      const reclassify = () => {
        const status = classifyScreen(readScreen(term));
        if (status === lastEmitted) return;
        lastEmitted = status;
        options.onEvent?.(
          status === "blocked" ? "blocked" : status === "done" ? "done" : "started",
        );
      };

      const scheduleClassify = () => {
        if (classifyTimer) clearTimeout(classifyTimer);
        classifyTimer = setTimeout(reclassify, CLASSIFY_DEBOUNCE_MS);
      };

      const onData = (bytes: Uint8Array) => {
        // A channel message already in flight can arrive after cleanup has run
        // (disposed = true) but before `kill` stops the source — guard against
        // writing into an about-to-be-disposed xterm.
        if (disposed) return;
        term.write(bytes);
        streamer.forward(bytes);
        scheduleClassify();
      };
      unlistenExit = tauriTransport.onExit((id, exitCode) => {
        if (id !== sessionId || !started) return;
        if (classifyTimer) clearTimeout(classifyTimer);
        const code = exitCode ?? 0;
        term.writeln(`\r\n[process exited with code ${code}]`);
        options.onExit?.(code);
        void streamer.close(exitCode);
        tauriTransport.kill(sessionId);
      });

      if (disposed) return;

      try {
        await tauriTransport.start(
          {
            id: sessionId,
            command: options.command,
            args: options.args,
            cwd: options.cwd,
            env: options.env ?? {},
            rows: term.rows,
            cols: term.cols,
          },
          onData,
        );
        if (disposed) return;
        started = true;
        writeDisposable = term.onData((data) => {
          tauriTransport.write(sessionId, data);
          if (data === "\r" || data === "\r\n") {
            lastEmitted = "working";
            options.onEvent?.("submitted");
            scheduleClassify();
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
      if (classifyTimer) clearTimeout(classifyTimer);
      writeDisposable?.dispose();
      resizeDisposable?.dispose();
      unlistenExit?.();
      tauriTransport.kill(sessionId);
      void streamer.close(null);
    };
  }, [sessionId]); // command/args/cwd/env intentionally omitted — launch-time only
}
