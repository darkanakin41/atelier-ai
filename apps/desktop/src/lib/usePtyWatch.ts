import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import { PtyWatcher, fromBase64 } from "./ptyStreaming";
import { PtyWatchMessageSchema } from "@atelier/shared";

type Options = {
  watchSessionId?: string;
};

export function usePtyWatch(paneId: string, termRef: RefObject<XTerm | null>, options: Options) {
  useEffect(() => {
    if (!options.watchSessionId) return;
    let disposed = false;
    const watcher = new PtyWatcher();

    (async () => {
      const term = termRef.current;
      if (!term) return;
      try {
        await watcher.connect(options.watchSessionId!, (raw) => {
          if (disposed) return;
          const parsed = PtyWatchMessageSchema.safeParse(JSON.parse(raw));
          if (!parsed.success) return;
          const message = parsed.data;
          if (message.type === "backlog") {
            for (const event of message.events) term.write(fromBase64(event.data));
          } else if (message.type === "chunk") {
            term.write(fromBase64(message.data));
          } else {
            term.writeln("\r\n[session ended]");
          }
        }, () => {
          if (disposed) return;
          term.writeln("\r\n[watch disconnected]");
        });
      } catch (err) {
        if (disposed) return;
        term.writeln(`\r\n[failed to watch session: ${String(err)}]`);
      }
    })();

    return () => {
      disposed = true;
      watcher.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneId, options.watchSessionId]);
}
