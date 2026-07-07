import { buildApp } from "./app.js";
import { startListener, stopListener } from "./db/listener.js";

const app = await buildApp();
await startListener();
app.addHook("onClose", async () => {
  await stopListener();
});

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";

try {
  await app.listen({ port, host });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
