import type { FastifyInstance } from "fastify";
import { PairMachineSchema } from "@atelier/shared";
import { db } from "../db/client.js";
import { machines } from "../db/schema.js";
import { isMachineOnline } from "../ws/machine-control.js";

export async function machineRoutes(app: FastifyInstance) {
  app.get("/machines", async () => {
    const rows = await db.select().from(machines);
    return rows.map((row) => ({ ...row, online: isMachineOnline(row.id) }));
  });

  app.post("/machines", async (req, reply) => {
    const body = PairMachineSchema.parse(req.body);
    const [created] = await db.insert(machines).values(body).returning();
    return reply.status(201).send({ ...created, online: isMachineOnline(created.id) });
  });
}
