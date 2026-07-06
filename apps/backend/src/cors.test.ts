import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import cors from "@fastify/cors";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";

describe("CORS ALLOWED_ORIGINS allowlist (buildApp)", () => {
  const original = process.env.ALLOWED_ORIGINS;
  let app: FastifyInstance;

  afterEach(async () => {
    if (original === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = original;
    await app?.close();
  });

  it("echoes an allowed origin when ALLOWED_ORIGINS is set", async () => {
    process.env.ALLOWED_ORIGINS = "https://app.example.com, tauri://localhost";
    app = await buildApp({ logger: false });
    await app.ready();

    const res = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "tauri://localhost" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe("tauri://localhost");
  });

  it("does not allow a disallowed origin when ALLOWED_ORIGINS is set", async () => {
    process.env.ALLOWED_ORIGINS = "https://app.example.com";
    app = await buildApp({ logger: false });
    await app.ready();

    const res = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "https://evil.example.com" },
    });

    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("reflects any origin when ALLOWED_ORIGINS is unset (fallback)", async () => {
    delete process.env.ALLOWED_ORIGINS;
    app = await buildApp({ logger: false });
    await app.ready();

    const res = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "https://anything.example.com" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe("https://anything.example.com");
  });
});

describe("CORS", () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    app = Fastify({ logger: false });
    await app.register(cors, { origin: true });
    app.get("/health", async () => ({ status: "ok" }));
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("reflects the request Origin so the desktop WebView can read the response", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "tauri://localhost" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe("tauri://localhost");
  });

  it("answers the preflight OPTIONS request", async () => {
    const res = await app.inject({
      method: "OPTIONS",
      url: "/health",
      headers: {
        origin: "http://localhost:1420",
        "access-control-request-method": "GET",
      },
    });

    expect(res.statusCode).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:1420");
  });
});
