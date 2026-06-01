import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { skills, skillFiles } from "../db/schema.js";
import { CreateSkillSchema } from "@atelier/shared";
import { hashSkillFiles } from "../lib/skillHash.js";

export async function skillRoutes(app: FastifyInstance) {
  app.get("/skills", async () => {
    return db.select().from(skills).orderBy(skills.name);
  });

  app.get<{ Params: { name: string } }>("/skills/:name", async (req, reply) => {
    const skill = await db.query.skills.findFirst({ where: eq(skills.name, req.params.name) });
    if (!skill) return reply.status(404).send({ error: "not found" });
    const files = await db.select().from(skillFiles).where(eq(skillFiles.skillId, skill.id));
    return {
      ...skill,
      files: files.map((f) => ({
        relPath: f.relPath,
        content: f.content.toString("base64"),
        mode: f.mode ?? undefined,
      })),
    };
  });

  app.post("/skills", async (req, reply) => {
    const body = CreateSkillSchema.parse(req.body);
    const existing = await db.query.skills.findFirst({ where: eq(skills.name, body.name) });
    if (existing) return reply.status(409).send({ error: "skill already exists" });
    const contentHash = hashSkillFiles(body.files);
    const [created] = await db
      .insert(skills)
      .values({ name: body.name, description: body.description, contentHash })
      .returning();
    await db.insert(skillFiles).values(
      body.files.map((f) => ({
        skillId: created.id,
        relPath: f.relPath,
        content: Buffer.from(f.content, "base64"),
        mode: f.mode ?? null,
      })),
    );
    return reply.status(201).send(created);
  });
}
