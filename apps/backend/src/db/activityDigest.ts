import { sql } from "drizzle-orm";
import type { ActivityCategory, ActivityDigestEntry } from "@atelier/shared";
import { db } from "./client.js";

// A still-open session with no pty_events for this long is treated as
// "awaitingInput" — a weak proxy (idle-time-since-last-output), since no
// OSC/status marker is persisted in pty_events to say the agent is actually
// sitting at a prompt vs. running a long, quiet command. See the schema
// comment in @atelier/shared's activityDigest types for the full caveat.
export const AWAITING_INPUT_IDLE_MINUTES = 5;

type RawDigestRow = Omit<ActivityDigestEntry, "category">;

// Pulled out of the SQL as a plain, independently-testable predicate rather
// than a CASE expression — a mocked db.execute can't exercise a CASE's
// boundary conditions (exit code 0 vs. non-zero vs. null), so this is the
// one place that logic actually runs and gets asserted against real inputs.
export function categorizeDigestRow(row: Pick<RawDigestRow, "exitedAt" | "exitCode">): ActivityCategory {
  if (row.exitedAt === null) return "awaitingInput";
  return row.exitCode !== null && row.exitCode !== 0 ? "errored" : "finished";
}

export async function getActivityDigest(since: Date): Promise<ActivityDigestEntry[]> {
  const idleCutoff = new Date(Date.now() - AWAITING_INPUT_IDLE_MINUTES * 60 * 1000);

  const result = await db.execute(sql`
    WITH last_event AS (
      SELECT session_id, MAX(ts) AS last_ts
      FROM pty_events
      GROUP BY session_id
    )
    SELECT
      s.id AS "sessionId",
      s.workspace_id AS "workspaceId",
      w.name AS "workspaceName",
      s.owner_machine_id AS "machineId",
      m.name AS "machineName",
      s.started_at AS "startedAt",
      s.exited_at AS "exitedAt",
      s.exit_code AS "exitCode",
      le.last_ts AS "lastEventAt"
    FROM sessions s
    JOIN workspaces w ON w.id = s.workspace_id
    LEFT JOIN machines m ON m.id = s.owner_machine_id
    LEFT JOIN last_event le ON le.session_id = s.id
    WHERE
      (s.exited_at IS NOT NULL AND s.exited_at > ${since})
      OR (
        s.exited_at IS NULL
        AND le.last_ts IS NOT NULL
        AND le.last_ts < ${idleCutoff}
        AND le.last_ts > ${since}
      )
    ORDER BY COALESCE(s.exited_at, le.last_ts) DESC
    LIMIT 100
  `);

  const rows = (result as unknown as { rows: RawDigestRow[] }).rows;
  return rows.map((row) => ({ ...row, category: categorizeDigestRow(row) }));
}
