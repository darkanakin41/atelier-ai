import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { db } from "../db/client.js";
import { sessions, ptyEvents } from "../db/schema.js";
import { PtyChunkSchema } from "@atelier/shared";
import { notify } from "../db/listener.js";

const HEARTBEAT_INTERVAL_MS = 30_000;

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

      socket.on("message", async (raw: Buffer) => {
        try {
          const chunk = PtyChunkSchema.parse(JSON.parse(raw.toString()));
          await db.transaction(async (tx) => {
            const [inserted] = await tx
              .insert(ptyEvents)
              .values({
                sessionId,
                ts: new Date(chunk.ts),
                data: Buffer.from(chunk.data, "base64"),
              })
              .returning({ id: ptyEvents.id });
            await notify(tx, { sessionId, kind: "chunk", eventId: inserted.id });
          });
        } catch (err) {
          if (err instanceof ZodError || err instanceof SyntaxError) {
            socket.close(1008, "invalid frame");
          } else {
            app.log.error(err);
          }
        }
      });

      let alive = true;
      socket.on("pong", () => {
        alive = true;
      });
      const heartbeat = setInterval(() => {
        if (!alive) {
          socket.terminate();
          return;
        }
        alive = false;
        socket.ping();
      }, HEARTBEAT_INTERVAL_MS);
      socket.on("close", () => clearInterval(heartbeat));
    },
  );
}
