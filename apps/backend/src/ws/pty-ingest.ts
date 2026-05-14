import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { sessions, ptyEvents } from "../db/schema.js";
import { PtyChunkSchema } from "@atelier/shared";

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
        const chunk = PtyChunkSchema.parse(JSON.parse(raw.toString()));
        await db.insert(ptyEvents).values({
          sessionId,
          ts: new Date(chunk.ts),
          data: Buffer.from(chunk.data, "base64"),
        });
      });
    },
  );
}
