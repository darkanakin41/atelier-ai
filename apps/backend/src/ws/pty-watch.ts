import type { FastifyInstance } from "fastify";
import { sessionExists, getTranscript } from "../db/ptyEvents.js";
import { registerWatcher } from "./broadcast.js";

export async function ptyWatchRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>(
    "/sessions/:id/watch",
    { websocket: true },
    async (socket, req) => {
      const sessionId = req.params.id;

      if (!(await sessionExists(sessionId))) {
        socket.close(1008, "session not found");
        return;
      }

      // Register the watcher BEFORE snapshotting the transcript so that no
      // chunk committed (and NOTIFY-fired) between the snapshot and
      // registration is lost. Because getTranscript awaits, a live chunk can
      // be dispatched to this socket during that window; buffer such sends and
      // flush them after the backlog so the client sees backlog-then-live
      // ordering with no gap and no duplication.
      const pending: Parameters<typeof socket.send>[] = [];
      const realSend = socket.send.bind(socket);
      socket.send = ((...args: Parameters<typeof socket.send>) => {
        pending.push(args);
      }) as typeof socket.send;

      registerWatcher(sessionId, socket);

      try {
        const events = await getTranscript(sessionId);
        // Any chunk committed during the getTranscript await lands in the
        // backlog snapshot AND is delivered via the live NOTIFY path. Dedup by
        // actual row-id membership: a live chunk whose eventId is present in
        // the backlog snapshot is already represented there, so drop it to
        // avoid a double write. A max-id watermark would be wrong — concurrent
        // ingest transactions can commit out of id order (id assigned at
        // INSERT, made visible at COMMIT), so the snapshot can hold a higher id
        // while a lower id is still uncommitted; that lower-id chunk is
        // genuinely new and must be forwarded, not dropped.
        const backlogIds = new Set(events.map((e) => e.id));
        // Keep the dedup filter installed for the LIFE of the connection, not
        // just the snapshot window. The live NOTIFY path (NOTIFY → getEventById
        // → sendToWatchers) is strictly slower than the already-in-flight
        // getTranscript SELECT, so a chunk captured in the backlog can arrive
        // again via that path AFTER this flush completes. Restoring the raw
        // socket.send here would let such a late duplicate through; a permanent
        // filter drops it. backlogIds is a fixed, bounded set (ptyEvents.id is
        // unique and never reused), so checking every future message against it
        // forever is correct and cheap — one Set.has per message, no growth.
        const filteredSend = ((...args: Parameters<typeof socket.send>) => {
          const [raw] = args;
          if (typeof raw === "string") {
            let parsed: { type?: unknown; eventId?: unknown } | null = null;
            try {
              parsed = JSON.parse(raw);
            } catch {
              parsed = null;
            }
            if (
              parsed?.type === "chunk" &&
              typeof parsed.eventId === "number" &&
              backlogIds.has(parsed.eventId)
            ) {
              return;
            }
          }
          realSend(...args);
        }) as typeof socket.send;
        socket.send = filteredSend;

        realSend(JSON.stringify({ type: "backlog", events }));
        for (const args of pending) filteredSend(...args);
      } catch {
        // The transcript fetch failed after the socket was already patched to
        // buffer. Without this the socket stays in buffer-forever mode and the
        // client sees a blank terminal; close it instead of serving nothing.
        socket.send = realSend;
        socket.close(1011, "transcript fetch failed");
      }
    },
  );
}
