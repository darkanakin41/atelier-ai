import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { db } from "../db/client.js";
import { connections } from "../db/schema.js";
import { ListTicketsRequestSchema, GetTicketRequestSchema } from "@atelier/shared";
import { getConnector } from "../connectors/registry.js";

async function loadConnection(id: string) {
  const [conn] = await db.select().from(connections).where(eq(connections.id, id));
  return conn;
}

export async function ticketRoutes(app: FastifyInstance) {
  app.post("/tickets/list", async (req, reply) => {
    const { connectionId, query, pageToken } = ListTicketsRequestSchema.parse(req.body);
    const conn = await loadConnection(connectionId);
    if (!conn) return reply.status(404).send({ error: "connection not found" });

    const connector = getConnector(conn.provider);
    // The query is user-built (board form) — a validation failure is a client error, not a 500.
    let validated: unknown;
    try {
      validated = connector.validateQuery(query);
    } catch (err) {
      if (err instanceof ZodError) return reply.status(400).send({ error: "invalid query", issues: err.issues });
      throw err;
    }
    return connector.listTickets(
      { baseUrl: conn.baseUrl, token: conn.token, email: conn.email ?? undefined },
      validated,
      pageToken,
    );
  });

  app.post("/tickets/get", async (req, reply) => {
    const { connectionId, id } = GetTicketRequestSchema.parse(req.body);
    const conn = await loadConnection(connectionId);
    if (!conn) return reply.status(404).send({ error: "connection not found" });

    return getConnector(conn.provider).getTicket(
      { baseUrl: conn.baseUrl, token: conn.token, email: conn.email ?? undefined },
      id,
    );
  });
}
