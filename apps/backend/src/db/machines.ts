import { eq } from "drizzle-orm";
import { db } from "./client.js";
import { machines } from "./schema.js";

export async function machineExists(id: string): Promise<boolean> {
  const [machine] = await db.select().from(machines).where(eq(machines.id, id));
  return !!machine;
}
