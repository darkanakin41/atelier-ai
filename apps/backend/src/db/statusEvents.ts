import { eq } from "drizzle-orm";
import { db } from "./client.js";
import { sessionStatusEvents } from "./schema.js";

export async function getStatusEventById(id: number) {
  const [event] = await db.select().from(sessionStatusEvents).where(eq(sessionStatusEvents.id, id));
  if (!event) return undefined;
  return {
    ts: event.ts,
    event: event.event,
    toolName: event.toolName,
    toolTarget: event.toolTarget,
  };
}
