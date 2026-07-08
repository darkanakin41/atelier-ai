import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { sessions } from "../db/schema.js";
import { CreateSessionSchema, CloseSessionSchema } from "@atelier/shared";
import { sessionExists, getTranscript } from "../db/ptyEvents.js";
import { notify } from "../db/listener.js";

export async function sessionRoutes(app: FastifyInstance) {
  app.get<{ Params: { workspaceId: string } }>(
    "/workspaces/:workspaceId/sessions",
    async (req) => {
      return db
        .select()
        .from(sessions)
        .where(eq(sessions.workspaceId, req.params.workspaceId))
        .orderBy(sessions.startedAt);
    },
  );

  app.post("/sessions", async (req, reply) => {
    const body = CreateSessionSchema.parse(req.body);
    const [created] = await db.insert(sessions).values(body).returning();
    return reply.status(201).send(created);
  });

  app.patch<{ Params: { id: string } }>("/sessions/:id/close", async (req, reply) => {
    const body = CloseSessionSchema.parse(req.body);
    const sessionId = req.params.id;
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(sessions)
        .set({ exitedAt: new Date(), exitCode: body.exitCode })
        .where(eq(sessions.id, sessionId))
        .returning();
      if (!row) return undefined;
      await notify(tx, { sessionId, kind: "closed" });
      return row;
    });
    if (!updated) return reply.status(404).send({ error: "not found" });
    return updated;
  });

  app.get<{ Params: { id: string } }>("/sessions/:id/transcript", async (req, reply) => {
    if (!(await sessionExists(req.params.id))) return reply.status(404).send({ error: "not found" });
    return getTranscript(req.params.id);
  });
}
