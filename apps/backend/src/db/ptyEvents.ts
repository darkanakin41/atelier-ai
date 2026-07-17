import { and, desc, eq, lt } from "drizzle-orm";
import { db } from "./client.js";
import { sessions, ptyEvents } from "./schema.js";

// Cap on the backlog sent to a newly-connecting watcher, mirroring the
// desktop's own scrollback ring buffer cap (apps/desktop/src-tauri/src/commands/scrollback.rs,
// MAX_SCROLLBACK_BYTES) so opening a watch pane on a long-running session
// never replays more output than the terminal itself would keep around.
export const WATCH_BACKLOG_MAX_BYTES = 2 * 1024 * 1024;

// Upper bound on rows fetched before the byte cap is applied, so a session
// with many tiny chunks can't force an unbounded row scan just to find where
// the byte cap falls.
export const WATCH_BACKLOG_MAX_ROWS = 5000;

// How long a session's pty_events rows are kept before pruneOldEvents removes
// them. Configurable via PTY_EVENTS_RETENTION_HOURS; defaults to 24h, which is
// well beyond the backlog cap above (recent history) while bounding table
// growth for long-lived sessions.
export const DEFAULT_PTY_EVENTS_RETENTION_HOURS = 24;

function retentionMs(): number {
  const hours = Number(process.env.PTY_EVENTS_RETENTION_HOURS);
  return (hours > 0 ? hours : DEFAULT_PTY_EVENTS_RETENTION_HOURS) * 60 * 60 * 1000;
}

export async function sessionExists(sessionId: string): Promise<boolean> {
  const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId));
  return !!session;
}

export async function getTranscript(sessionId: string) {
  const events = await db
    .select()
    .from(ptyEvents)
    .where(eq(ptyEvents.sessionId, sessionId))
    .orderBy(desc(ptyEvents.id))
    .limit(WATCH_BACKLOG_MAX_ROWS);

  const bounded: typeof events = [];
  let bytes = 0;
  for (const event of events) {
    bytes += (event.data as unknown as Buffer).length;
    bounded.push(event);
    if (bytes >= WATCH_BACKLOG_MAX_BYTES) break;
  }
  bounded.reverse();

  return bounded.map((e) => ({
    id: e.id,
    ts: e.ts,
    data: Buffer.from(e.data as unknown as Buffer).toString("base64"),
  }));
}

export async function pruneOldEvents(sessionId: string): Promise<void> {
  const cutoff = new Date(Date.now() - retentionMs());
  await db.delete(ptyEvents).where(and(eq(ptyEvents.sessionId, sessionId), lt(ptyEvents.ts, cutoff)));
}

export async function getEventById(id: number) {
  const [event] = await db.select().from(ptyEvents).where(eq(ptyEvents.id, id));
  if (!event) return undefined;
  return { ts: event.ts, data: Buffer.from(event.data as unknown as Buffer).toString("base64") };
}
