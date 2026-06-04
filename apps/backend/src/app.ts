import Fastify, { type FastifyServerOptions } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { workspaceRoutes } from "./routes/workspaces.js";
import { sessionRoutes } from "./routes/sessions.js";
import { preferenceRoutes } from "./routes/preferences.js";
import { skillRoutes } from "./routes/skills.js";
import { ptyIngestRoutes } from "./ws/pty-ingest.js";

export async function buildApp(options: FastifyServerOptions = { logger: true }) {
  const app = Fastify(options);

  await app.register(cors, { origin: true });
  await app.register(websocket);

  app.get("/", async () => ({ name: "atelier-backend", status: "ok" }));
  app.get("/health", async () => ({ status: "ok" }));

  await app.register(workspaceRoutes);
  await app.register(sessionRoutes);
  await app.register(preferenceRoutes);
  await app.register(skillRoutes);
  await app.register(ptyIngestRoutes);

  return app;
}
