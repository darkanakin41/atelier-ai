import { useEffect, useRef } from "react";
import type { Session } from "@atelier/shared";
import { PtyWatchMessageSchema } from "@atelier/shared";
import { Terminal, type TerminalHandle } from "./Terminal";
import { backendClient, BACKEND_URL } from "../lib/backendClient";
import { PtyWatcher, fromBase64 } from "../lib/ptyWatch";

export function SessionView({ session, onBack }: { session: Session; onBack: () => void }) {
  const termRef = useRef<TerminalHandle>(null);

  useEffect(() => {
    let cancelled = false;

    if (session.exitedAt !== null) {
      backendClient
        .getTranscript(session.id)
        .then((events) => {
          if (cancelled) return;
          for (const event of events) termRef.current?.write(fromBase64(event.data));
        })
        .catch(() => {
          if (cancelled) return;
          termRef.current?.writeln("[failed to load transcript]");
        });
      return () => {
        cancelled = true;
      };
    }

    const watcher = new PtyWatcher();
    const wsUrl = `${BACKEND_URL.replace(/^http/, "ws")}/sessions/${session.id}/watch`;
    watcher
      .connect(
        wsUrl,
        (raw) => {
          if (cancelled) return;
          const parsed = PtyWatchMessageSchema.safeParse(JSON.parse(raw));
          if (!parsed.success) return;
          const message = parsed.data;
          if (message.type === "backlog") {
            for (const event of message.events) termRef.current?.write(fromBase64(event.data));
          } else if (message.type === "chunk") {
            termRef.current?.write(fromBase64(message.data));
          } else {
            termRef.current?.writeln("\r\n[session ended]");
          }
        },
        () => {
          if (cancelled) return;
          termRef.current?.writeln("\r\n[watch disconnected]");
        },
      )
      .catch(() => {
        if (cancelled) return;
        termRef.current?.writeln("\r\n[failed to watch session]");
      });

    return () => {
      cancelled = true;
      watcher.close();
    };
  }, [session.id, session.exitedAt]);

  return (
    <div className="flex h-full flex-col">
      <button
        type="button"
        onClick={onBack}
        className="w-fit p-2 font-mono text-xs text-neutral-400 hover:text-neutral-200"
      >
        ← Sessions
      </button>
      <div className="min-h-0 flex-1">
        <Terminal ref={termRef} />
      </div>
    </div>
  );
}
