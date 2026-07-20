import Fastify, { type FastifyServerOptions } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { workspaceRoutes } from "./routes/workspaces.js";
import { sessionRoutes } from "./routes/sessions.js";
import { preferenceRoutes } from "./routes/preferences.js";
import { skillRoutes } from "./routes/skills.js";
import { connectionRoutes } from "./routes/connections.js";
import { ticketRoutes } from "./routes/tickets.js";
import { machineRoutes } from "./routes/machines.js";
import { activityDigestRoutes } from "./routes/activityDigest.js";
import { ptyIngestRoutes } from "./ws/pty-ingest.js";
import { ptyWatchRoutes } from "./ws/pty-watch.js";
import { machineControlRoutes } from "./ws/machine-control.js";
import { zodErrorHandler } from "./lib/errorHandler.js";

export async function buildApp(options: FastifyServerOptions = { logger: true }) {
  const app = Fastify(options);

  app.setErrorHandler(zodErrorHandler);

  const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(",").map((o) => o.trim()).filter(Boolean);
  await app.register(cors, { origin: allowedOrigins?.length ? allowedOrigins : true });
  await app.register(websocket);

  app.get("/", async () => ({ name: "atelier-backend", status: "ok" }));
  app.get("/health", async () => ({ status: "ok" }));

  await app.register(workspaceRoutes);
  await app.register(sessionRoutes);
  await app.register(preferenceRoutes);
  await app.register(skillRoutes);
  await app.register(connectionRoutes);
  await app.register(ticketRoutes);
  await app.register(machineRoutes);
  await app.register(activityDigestRoutes);
  await app.register(ptyIngestRoutes);
  await app.register(ptyWatchRoutes);
  await app.register(machineControlRoutes);

  return app;
}
