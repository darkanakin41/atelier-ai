import { asc, eq } from "drizzle-orm";
import { db } from "./client.js";
import { sessions, ptyEvents } from "./schema.js";

export async function sessionExists(sessionId: string): Promise<boolean> {
  const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId));
  return !!session;
}

export async function getTranscript(sessionId: string) {
  const events = await db
    .select()
    .from(ptyEvents)
    .where(eq(ptyEvents.sessionId, sessionId))
    .orderBy(asc(ptyEvents.ts));
  return events.map((e) => ({
    id: e.id,
    ts: e.ts,
    data: Buffer.from(e.data as unknown as Buffer).toString("base64"),
  }));
}

export async function getEventById(id: number) {
  const [event] = await db.select().from(ptyEvents).where(eq(ptyEvents.id, id));
  if (!event) return undefined;
  return { ts: event.ts, data: Buffer.from(event.data as unknown as Buffer).toString("base64") };
}
