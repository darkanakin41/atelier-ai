import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { skillRoutes } from "./skills.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  query: { skills: { findFirst: vi.fn() } },
}));
vi.mock("../db/client.js", () => ({ db: mockDb }));

const sampleSkill = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "pdf-tools",
  description: "Extract & fill PDF forms",
  contentHash: "abc",
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

describe("skillRoutes", () => {
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);
    await app.register(skillRoutes);
    await app.ready();
  });
  afterEach(async () => { await app.close(); });

  describe("GET /skills", () => {
    it("returns the list", async () => {
      const chain = { from: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue([sampleSkill]);
      mockDb.select.mockReturnValue(chain);
      const res = await app.inject({ method: "GET", url: "/skills" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([sampleSkill]);
    });
  });

  describe("POST /skills", () => {
    const body = {
      name: "pdf-tools",
      description: "Extract & fill PDF forms",
      files: [{ relPath: "SKILL.md", content: "aGVsbG8=" }],
    };
    it("returns 409 when the name already exists", async () => {
      mockDb.query.skills.findFirst.mockResolvedValue(sampleSkill);
      const res = await app.inject({
        method: "POST", url: "/skills",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "skill already exists" });
    });
    it("creates the skill and its files, returns 201", async () => {
      mockDb.query.skills.findFirst.mockResolvedValue(undefined);
      const created = { ...sampleSkill };
      const skillChain = { values: vi.fn(), returning: vi.fn() };
      skillChain.values.mockReturnValue(skillChain);
      skillChain.returning.mockResolvedValue([created]);
      const filesChain = { values: vi.fn().mockResolvedValue(undefined) };
      mockDb.insert.mockReturnValueOnce(skillChain).mockReturnValueOnce(filesChain);
      const res = await app.inject({
        method: "POST", url: "/skills",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ name: "pdf-tools" });
      expect(skillChain.values).toHaveBeenCalledWith(
        expect.objectContaining({ name: "pdf-tools", contentHash: expect.any(String) }),
      );
      expect(filesChain.values).toHaveBeenCalledWith([
        expect.objectContaining({ relPath: "SKILL.md", skillId: created.id }),
      ]);
    });
    it("returns 400 on an invalid body (empty files)", async () => {
      const res = await app.inject({
        method: "POST", url: "/skills",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "x", description: "d", files: [] }),
      });
      expect(res.statusCode).toBe(400);
    });
  });
});
