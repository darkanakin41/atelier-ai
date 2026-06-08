import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { connections } from "../db/schema.js";
import { CreateConnectionSchema, UpdateConnectionSchema } from "@atelier/shared";
import { getConnector } from "../connectors/registry.js";

// Token is never selected/returned — it stays server-side (backend-proxy model).
const publicColumns = {
  id: connections.id,
  name: connections.name,
  provider: connections.provider,
  baseUrl: connections.baseUrl,
  email: connections.email,
  createdAt: connections.createdAt,
  updatedAt: connections.updatedAt,
};

export async function connectionRoutes(app: FastifyInstance) {
  app.get("/connections", async () => {
    return db.select(publicColumns).from(connections).orderBy(connections.createdAt);
  });

  app.post("/connections", async (req, reply) => {
    const body = CreateConnectionSchema.parse(req.body);
    const [created] = await db.insert(connections).values(body).returning(publicColumns);
    return reply.status(201).send(created);
  });

  app.patch<{ Params: { id: string } }>("/connections/:id", async (req, reply) => {
    const body = UpdateConnectionSchema.parse(req.body);
    const [updated] = await db
      .update(connections)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(connections.id, req.params.id))
      .returning(publicColumns);
    if (!updated) return reply.status(404).send({ error: "not found" });
    return updated;
  });

  app.delete<{ Params: { id: string } }>("/connections/:id", async (req, reply) => {
    const [deleted] = await db
      .delete(connections)
      .where(eq(connections.id, req.params.id))
      .returning({ id: connections.id });
    if (!deleted) return reply.status(404).send({ error: "not found" });
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string } }>("/connections/:id/test", async (req, reply) => {
    const [conn] = await db.select().from(connections).where(eq(connections.id, req.params.id));
    if (!conn) return reply.status(404).send({ error: "not found" });
    try {
      await getConnector(conn.provider).testConnection({
        baseUrl: conn.baseUrl,
        token: conn.token,
        email: conn.email ?? undefined,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  });
}
