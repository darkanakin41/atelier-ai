import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { preferences } from "../db/schema.js";
import { PreferenceKeySchema } from "@atelier/shared";

export async function preferenceRoutes(app: FastifyInstance) {
  app.get("/preferences", async () => {
    const rows = await db.select().from(preferences);
    return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  });

  app.put<{ Params: { key: string } }>("/preferences/:key", async (req) => {
    const key = PreferenceKeySchema.parse(req.params.key);
    const value = JSON.stringify((req.body as { value: unknown }).value);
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
