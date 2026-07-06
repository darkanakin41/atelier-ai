import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { zodErrorHandler } from "./errorHandler.js";

describe("zodErrorHandler", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);

    app.get("/zod", async () => {
      z.object({ name: z.string() }).parse({});
    });
    app.get("/boom", async () => {
      throw new Error("something broke");
    });

    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("responds 400 with the ZodError body shape for a ZodError", async () => {
    const res = await app.inject({ method: "GET", url: "/zod" });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body).toMatchObject({ error: "invalid request" });
    expect(Array.isArray(body.issues)).toBe(true);
    expect(body.issues[0]).toMatchObject({ path: ["name"], code: "invalid_type" });
  });

  it("passes non-Zod errors through to Fastify's default 500 handling", async () => {
    const res = await app.inject({ method: "GET", url: "/boom" });

    expect(res.statusCode).toBe(500);
    const body = res.json();
    expect(body.message).toBe("something broke");
    expect(body).not.toHaveProperty("issues");
  });
});
