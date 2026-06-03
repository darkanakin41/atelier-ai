import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import cors from "@fastify/cors";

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
