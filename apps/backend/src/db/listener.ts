import createSubscriber from "pg-listen";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

export const CHANNEL = "pty_session_events";

export const NotifyPayloadSchema = z.union([
  z.object({ sessionId: z.string(), kind: z.literal("chunk"), eventId: z.number() }),
  z.object({ sessionId: z.string(), kind: z.literal("closed") }),
  z.object({
    sessionId: z.string(),
    kind: z.literal("controlChanged"),
    controllerMachineId: z.string().uuid().nullable(),
  }),
  z.object({ sessionId: z.string(), kind: z.literal("statusEvent"), eventId: z.number() }),
]);

export type NotifyPayload = z.infer<typeof NotifyPayloadSchema>;

export function notify(tx: { execute: (query: SQL) => Promise<unknown> }, payload: NotifyPayload): Promise<unknown> {
  return tx.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify(payload)})`);
}

export const subscriber = createSubscriber({ connectionString: process.env.DATABASE_URL });

subscriber.events.on("error", (err) => {
  console.error("pty listener error", err);
});

export async function startListener(): Promise<void> {
  await subscriber.connect();
  await subscriber.listenTo(CHANNEL);
}

export async function stopListener(): Promise<void> {
  await subscriber.close();
}
