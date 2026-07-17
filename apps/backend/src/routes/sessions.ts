import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { sessions } from "../db/schema.js";
import { CreateSessionSchema, CloseSessionSchema, TakeControlRequestSchema, SessionSearchQuerySchema } from "@atelier/shared";
import { sessionExists, getTranscript } from "../db/ptyEvents.js";
import { searchSessions } from "../db/sessionSearch.js";
import { notify } from "../db/listener.js";
import { machineExists } from "../db/machines.js";
import { takeControl } from "../db/sessions.js";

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

  // Reassigns which machine may currently send input to this session. Any
  // paired machine can request control (same no-auth baseline as the rest of
  // the backend) — the only gate is that requestingMachineId must name a
  // real paired machine, not an arbitrary/unpaired id.
  app.post<{ Params: { id: string } }>("/sessions/:id/take-control", async (req, reply) => {
    const { requestingMachineId } = TakeControlRequestSchema.parse(req.body);
    if (!(await machineExists(requestingMachineId))) {
      return reply.status(400).send({ error: "requesting machine is not paired" });
    }

    const updated = await takeControl(req.params.id, requestingMachineId);
    if (!updated) return reply.status(404).send({ error: "not found" });
    return updated;
  });

  app.get<{ Querystring: { q?: string } }>("/sessions/search", async (req) => {
    const { q } = SessionSearchQuerySchema.parse(req.query);
    return searchSessions(q);
  });

  app.get<{ Params: { id: string } }>("/sessions/:id/transcript", async (req, reply) => {
    if (!(await sessionExists(req.params.id))) return reply.status(404).send({ error: "not found" });
    return getTranscript(req.params.id);
  });
}
