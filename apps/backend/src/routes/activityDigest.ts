import type { FastifyInstance } from "fastify";
import { ActivityDigestQuerySchema } from "@atelier/shared";
import { getActivityDigest } from "../db/activityDigest.js";

export async function activityDigestRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { since?: string } }>("/activity/digest", async (req) => {
    const { since } = ActivityDigestQuerySchema.parse(req.query);
    return getActivityDigest(new Date(since));
  });
}
