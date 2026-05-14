import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { workspaces } from "../db/schema.js";
import {
  CreateWorkspaceSchema,
  UpdateWorkspaceSchema,
} from "@atelier/shared";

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
}
