import type { FastifyInstance } from "fastify";
import { PairMachineSchema } from "@atelier/shared";
import { db } from "../db/client.js";
import { machines } from "../db/schema.js";
import { touchLastSeen, isRecentlySeen } from "../db/machines.js";

export async function machineRoutes(app: FastifyInstance) {
  app.get("/machines", async () => {
    const rows = await db.select().from(machines);
    return rows.map((row) => ({ ...row, online: isRecentlySeen(row.lastSeenAt) }));
  });

  app.post("/machines", async (req, reply) => {
    const body = PairMachineSchema.parse(req.body);
    const [created] = await db
      .insert(machines)
      .values({ ...body, lastSeenAt: new Date() })
      .returning();
    return reply.status(201).send({ ...created, online: isRecentlySeen(created.lastSeenAt) });
  });

  app.patch<{ Params: { id: string } }>("/machines/:id/heartbeat", async (req, reply) => {
    const updated = await touchLastSeen(req.params.id);
    if (!updated) return reply.status(404).send({ error: "not found" });
    return reply.status(204).send();
  });
}
