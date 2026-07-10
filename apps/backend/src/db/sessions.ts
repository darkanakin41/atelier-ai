import { and, eq, isNotNull, ne, sql, type SQL } from "drizzle-orm";
import { db } from "./client.js";
import { sessions } from "./schema.js";
import { notify } from "./listener.js";

export async function getSession(id: string) {
  const [session] = await db.select().from(sessions).where(eq(sessions.id, id));
  return session;
}

// Shared by takeControl and revertControlToOwner: both reassign
// controllerMachineId inside a transaction and NOTIFY the change on success,
// differing only in the new value and an optional extra guard condition.
async function setController(sessionId: string, controllerMachineId: string | SQL, extraWhere?: SQL) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(sessions)
      .set({ controllerMachineId })
      .where(extraWhere ? and(eq(sessions.id, sessionId), extraWhere) : eq(sessions.id, sessionId))
      .returning();
    if (!row) return undefined;
    await notify(tx, { sessionId, kind: "controlChanged", controllerMachineId: row.controllerMachineId });
    return row;
  });
}

export async function takeControl(sessionId: string, requestingMachineId: string) {
  return setController(sessionId, requestingMachineId);
}

// Reassigns control back to the owning machine when the current controller's
// watch connection disconnects. The extra WHERE conditions are the whole
// safety net: only reverts if `machineId` is still the controller (a
// take-control race could have already moved it elsewhere) and control was
// actually delegated away from the owner in the first place (nothing to
// revert otherwise) — so this is a safe no-op when either condition doesn't
// hold.
export async function revertControlToOwner(sessionId: string, machineId: string): Promise<boolean> {
  const row = await setController(
    sessionId,
    sql`${sessions.ownerMachineId}`,
    and(
      eq(sessions.controllerMachineId, machineId),
      isNotNull(sessions.ownerMachineId),
      ne(sessions.ownerMachineId, sessions.controllerMachineId),
    ),
  );
  return !!row;
}
