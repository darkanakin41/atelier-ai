import Fastify from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { workspaceRoutes } from "./routes/workspaces.js";
import { sessionRoutes } from "./routes/sessions.js";
import { preferenceRoutes } from "./routes/preferences.js";
import { skillRoutes } from "./routes/skills.js";
import { ptyIngestRoutes } from "./ws/pty-ingest.js";

const app = Fastify({ logger: true });

await app.register(cors, { origin: true });

await app.register(websocket);

app.get("/health", async () => ({ status: "ok" }));

await app.register(workspaceRoutes);
await app.register(sessionRoutes);
await app.register(preferenceRoutes);
await app.register(skillRoutes);
await app.register(ptyIngestRoutes);

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";

try {
  await app.listen({ port, host });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
