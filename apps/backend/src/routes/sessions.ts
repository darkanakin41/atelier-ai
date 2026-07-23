import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { sessions, sessionStatusEvents } from "../db/schema.js";
import { CreateSessionSchema, CloseSessionSchema, TakeControlRequestSchema, SessionSearchQuerySchema, StatusEventBodySchema } from "@atelier/shared";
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

  // Primary delivery path for agent status events (started/blocked/done/tool):
  // the installed Claude Code hook posts here directly (local or remote host);
  // status_hooks.rs falls back to its local-file write when this fails. No
  // auth here, same no-auth baseline as the rest of this backend.
  app.post<{ Params: { id: string } }>("/sessions/:id/status-event", async (req, reply) => {
    const sessionId = req.params.id;
    if (!(await sessionExists(sessionId))) return reply.status(404).send({ error: "not found" });

    const body = StatusEventBodySchema.parse(req.body);
    const created = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(sessionStatusEvents)
        .values({
          sessionId,
          ts: new Date(body.ts),
          event: body.event,
          toolName: body.toolName ?? null,
          toolTarget: body.toolTarget ?? null,
        })
        .returning();
      await notify(tx, { sessionId, kind: "statusEvent", eventId: inserted.id });
      return inserted;
    });

    return reply.status(201).send(created);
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
