import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { workspaces, sessions } from "../db/schema.js";
import {
  CreateWorkspaceSchema,
  UpdateWorkspaceSchema,
  RelayLaunchRequestSchema,
} from "@atelier/shared";
import { isMachineOnline, sendCommand, awaitLaunchAck } from "../ws/machine-control.js";
import { machineExists } from "../db/machines.js";

export async function workspaceRoutes(app: FastifyInstance) {
  app.get("/workspaces", async () => {
    return db.select().from(workspaces).orderBy(workspaces.createdAt);
  });

  app.post("/workspaces", async (req, reply) => {
    const body = CreateWorkspaceSchema.parse(req.body);
    const [created] = await db.insert(workspaces).values(body).returning();
    return reply.status(201).send(created);
  });

  app.patch<{ Params: { id: string } }>("/workspaces/:id", async (req, reply) => {
    const body = UpdateWorkspaceSchema.parse(req.body);
    const [updated] = await db
      .update(workspaces)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(workspaces.id, req.params.id))
      .returning();
    if (!updated) return reply.status(404).send({ error: "not found" });
    return updated;
  });

  app.delete<{ Params: { id: string } }>("/workspaces/:id", async (req, reply) => {
    const [deleted] = await db
      .delete(workspaces)
      .where(eq(workspaces.id, req.params.id))
      .returning();
    if (!deleted) return reply.status(404).send({ error: "not found" });
    return reply.status(204).send();
  });

  // Trigger a session launch on the workspace's home machine from a
  // different (requesting) machine. Reuses the existing session-creation/
  // ingest/watch plumbing end to end — the only new wire path is the
  // control-socket round trip that tells the home machine to spawn locally.
  app.post<{ Params: { id: string } }>("/workspaces/:id/relay-launch", async (req, reply) => {
    const { requestingMachineId } = RelayLaunchRequestSchema.parse(req.body);
    if (!(await machineExists(requestingMachineId))) {
      return reply.status(400).send({ error: "requesting machine is not paired" });
    }

    const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, req.params.id));
    if (!workspace) return reply.status(404).send({ error: "not found" });
    if (!workspace.homeMachineId) {
      return reply.status(400).send({ error: "workspace has no home machine — launch it directly" });
    }
    if (!isMachineOnline(workspace.homeMachineId)) {
      return reply.status(409).send({ error: "home machine is offline" });
    }

    const requestId = crypto.randomUUID();
    const delivered = sendCommand(workspace.homeMachineId, {
      type: "launchWorkspace",
      requestId,
      workspaceId: workspace.id,
      requestingMachineId,
    });
    if (!delivered) return reply.status(409).send({ error: "home machine is offline" });

    let sessionId: string;
    try {
      sessionId = await awaitLaunchAck(requestId, workspace.homeMachineId);
    } catch (err) {
      return reply.status(504).send({ error: err instanceof Error ? err.message : String(err) });
    }

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId));
    if (!session) return reply.status(500).send({ error: "session was not found after launch" });
    return session;
  });
}
