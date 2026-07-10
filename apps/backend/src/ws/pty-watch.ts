import type { FastifyInstance } from "fastify";
import { sessionExists, getTranscript } from "../db/ptyEvents.js";
import { getSession, revertControlToOwner } from "../db/sessions.js";
import { registerWatcher } from "./broadcast.js";
import { sendCommand } from "./machine-control.js";
import { PtyWatchInputSchema } from "@atelier/shared";

export async function ptyWatchRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: { machineId?: string } }>(
    "/sessions/:id/watch",
    { websocket: true },
    async (socket, req) => {
      const sessionId = req.params.id;
      // The web viewer passes no machineId, so it can never match a session's
      // controllerMachineId and stays permanently read-only by construction —
      // no separate read-only flag needed for that client.
      const machineId = req.query.machineId;

      if (!(await sessionExists(sessionId))) {
        socket.close(1008, "session not found");
        return;
      }

      // Tracked in-memory for this connection rather than re-read from the DB
      // on every input frame: seeded from the initial backlog fetch below,
      // then kept current by the filteredSend interception of controlChanged
      // broadcasts (see below) — the same event that tells the client control
      // changed also updates the server-side gate for this socket. A DB read
      // per keystroke would both cost a query per frame and let concurrent
      // frames' awaits resolve out of order, reordering typed input; this has
      // neither problem since the check becomes synchronous.
      // undefined = not yet known (connection still initializing) — treated
      // as "deny" by the message handler below, since no legitimate input can
      // have been authorized yet.
      let currentControllerMachineId: string | null | undefined;
      let ownerMachineId: string | null = null;

      socket.on("message", (raw: Buffer) => {
        if (!machineId) return;
        let json: unknown;
        try {
          json = JSON.parse(raw.toString());
        } catch {
          return;
        }
        const parsed = PtyWatchInputSchema.safeParse(json);
        if (!parsed.success) return;

        if (currentControllerMachineId === undefined || currentControllerMachineId !== machineId) {
          socket.send(JSON.stringify({ type: "controlDenied" }));
          return;
        }
        // Best-effort like every other cross-machine relay in this app — if
        // the owner machine is offline the input is silently dropped rather
        // than surfaced as an error frame; no schema exists for that case and
        // adding one is out of scope for this phase.
        if (ownerMachineId) {
          sendCommand(ownerMachineId, { type: "writeInput", sessionId, data: parsed.data.data });
        }
      });

      // Auto-revert: if the disconnecting watcher was the current controller,
      // hand control back to the owning machine so the session never gets
      // stuck controlled by a machine that's no longer watching.
      socket.on("close", () => {
        if (machineId) void revertControlToOwner(sessionId, machineId);
      });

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
        const [events, session] = await Promise.all([getTranscript(sessionId), getSession(sessionId)]);
        ownerMachineId = session?.ownerMachineId ?? null;
        currentControllerMachineId = session?.controllerMachineId ?? null;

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
        //
        // controlChanged frames from broadcast.ts carry the raw
        // controllerMachineId (shared across every watcher of this session) —
        // this filter both updates this connection's own gate from it and
        // rewrites the outgoing frame to the personalized isController/
        // ownerMachineId shape before it ever reaches the client, so no
        // watcher (including the intentionally-read-only web viewer) ever
        // learns another machine's real controller/owner id.
        const filteredSend = ((...args: Parameters<typeof socket.send>) => {
          const [raw] = args;
          if (typeof raw === "string") {
            let parsed: { type?: unknown; eventId?: unknown; controllerMachineId?: unknown } | null = null;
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
            if (parsed?.type === "controlChanged") {
              currentControllerMachineId = (parsed.controllerMachineId as string | null | undefined) ?? null;
              const isController = !!machineId && currentControllerMachineId === machineId;
              realSend(JSON.stringify({
                type: "controlChanged",
                isController,
                ownerMachineId: isController ? ownerMachineId : null,
              }));
              return;
            }
          }
          realSend(...args);
        }) as typeof socket.send;
        socket.send = filteredSend;

        const isController = !!machineId && currentControllerMachineId === machineId;
        realSend(JSON.stringify({
          type: "backlog",
          events,
          isController,
          ownerMachineId: isController ? ownerMachineId : null,
        }));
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
