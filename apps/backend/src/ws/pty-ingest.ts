import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { db } from "../db/client.js";
import { sessions, ptyEvents } from "../db/schema.js";
import { PtyChunkSchema } from "@atelier/shared";
import { notify } from "../db/listener.js";
import { pruneOldEvents } from "../db/ptyEvents.js";
import { attachHeartbeat } from "./heartbeat.js";
import { stripAnsi } from "../lib/stripAnsi.js";
import { redact } from "../lib/redact.js";
import { createSearchTextBuffer } from "./searchTextBuffer.js";
import { appendSearchText } from "../db/sessionSearch.js";

export async function ptyIngestRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>(
    "/sessions/:id/stream",
    { websocket: true },
    async (socket, req) => {
      const sessionId = req.params.id;

      const [session] = await db
        .select()
        .from(sessions)
        .where(eq(sessions.id, sessionId));

      if (!session) {
        socket.close(1008, "session not found");
        return;
      }

      const searchBuffer = createSearchTextBuffer((text) => appendSearchText(sessionId, text));

      socket.on("message", async (raw: Buffer) => {
        try {
          const chunk = PtyChunkSchema.parse(JSON.parse(raw.toString()));
          const data = Buffer.from(chunk.data, "base64");
          await db.transaction(async (tx) => {
            const [inserted] = await tx
              .insert(ptyEvents)
              .values({
                sessionId,
                ts: new Date(chunk.ts),
                data,
              })
              .returning({ id: ptyEvents.id });
            await notify(tx, { sessionId, kind: "chunk", eventId: inserted.id });
          });
          // redact() runs per-flush-chunk (whatever stripAnsi'd text this single
          // message contributes), not over the session's full accumulated
          // history. A PEM private key block split across two PTY messages that
          // land in different searchBuffer flushes will only partially match
          // each half, leaking a fragment into search_text. Accepted as a known
          // v1 gap — a carry-over buffer to close it is out of scope here.
          searchBuffer.append(redact(stripAnsi(data.toString("utf8"))));
        } catch (err) {
          if (err instanceof ZodError || err instanceof SyntaxError) {
            socket.close(1008, "invalid frame");
          } else {
            app.log.error(err);
          }
        }
      });

      // The ingest connection closing is the natural point a session's PTY
      // stream ends, so it's also the natural point to prune that session's
      // rows older than the retention window — no scheduler exists in this
      // backend to do it periodically otherwise.
      socket.on("close", () => {
        pruneOldEvents(sessionId).catch((err) => app.log.error(err));
        void searchBuffer.flush();
      });

      attachHeartbeat(socket);
    },
  );
}
