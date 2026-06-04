import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../db/client.js";
import { preferences } from "../db/schema.js";
import { PreferenceKeySchema } from "@atelier/shared";

const PreferenceBodySchema = z.object({
  value: z.unknown().refine((v) => v !== undefined && v !== null, {
    message: "value is required",
  }),
});

export async function preferenceRoutes(app: FastifyInstance) {
  app.get("/preferences", async () => {
    const rows = await db.select().from(preferences);
    const entries: [string, unknown][] = [];
    for (const r of rows) {
      try {
        entries.push([r.key, JSON.parse(r.value)]);
      } catch {
        // Skip rows holding non-JSON values so one bad row can't break the endpoint.
      }
    }
    return Object.fromEntries(entries);
  });

  app.put<{ Params: { key: string } }>("/preferences/:key", async (req, reply) => {
    const key = PreferenceKeySchema.parse(req.params.key);
    const parsedBody = PreferenceBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return reply.code(400).send({ error: "Invalid request body" });
    }
    const value = JSON.stringify(parsedBody.data.value);
    const [upserted] = await db
      .insert(preferences)
      .values({ key, value, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: preferences.key,
        set: { value, updatedAt: new Date() },
      })
      .returning();
    return upserted;
  });
}
