import { eq } from "drizzle-orm";
import { db } from "./client.js";
import { machines } from "./schema.js";

// Interim online heuristic until the control-socket registry (a later
// phase) becomes the source of truth: a machine is "online" if it has
// heartbeated recently.
const ONLINE_THRESHOLD_MS = 60_000;

export function isRecentlySeen(lastSeenAt: Date | null): boolean {
  if (!lastSeenAt) return false;
  return Date.now() - lastSeenAt.getTime() < ONLINE_THRESHOLD_MS;
}

export async function machineExists(id: string): Promise<boolean> {
  const [machine] = await db.select().from(machines).where(eq(machines.id, id));
  return !!machine;
}

export async function touchLastSeen(id: string) {
  const [updated] = await db
    .update(machines)
    .set({ lastSeenAt: new Date() })
    .where(eq(machines.id, id))
    .returning();
  return updated;
}
