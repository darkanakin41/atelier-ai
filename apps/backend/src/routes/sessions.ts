import type { FastifyInstance } from "fastify";
import { asc, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { sessions, ptyEvents } from "../db/schema.js";
import { CreateSessionSchema, CloseSessionSchema } from "@atelier/shared";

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
    const [updated] = await db
      .update(sessions)
      .set({ exitedAt: new Date(), exitCode: body.exitCode })
      .where(eq(sessions.id, req.params.id))
      .returning();
    if (!updated) return reply.status(404).send({ error: "not found" });
    return updated;
  });

  app.get<{ Params: { id: string } }>("/sessions/:id/transcript", async (req, reply) => {
    const [session] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, req.params.id));
    if (!session) return reply.status(404).send({ error: "not found" });

    const events = await db
      .select()
      .from(ptyEvents)
      .where(eq(ptyEvents.sessionId, req.params.id))
      .orderBy(asc(ptyEvents.ts));

    return events.map((e) => ({
      ts: e.ts,
      data: Buffer.from(e.data as unknown as Buffer).toString("base64"),
    }));
  });
}
