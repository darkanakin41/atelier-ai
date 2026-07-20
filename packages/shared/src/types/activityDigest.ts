import { z } from "zod";

// GET /activity/digest?since= — cross-machine "what happened while I was
// away" query. `since` is the caller's last-seen timestamp; the backend has
// no per-user concept, so this is passed by the client rather than looked up
// server-side (see apps/desktop/src/store/activityDigest.ts).
export const ActivityDigestQuerySchema = z.object({
  since: z.string().datetime(),
});

// "errored"/"finished" come from a session's stored exitCode/exitedAt — a
// reliable signal. "awaitingInput" is a weak proxy: a still-open session with
// no pty_events for AWAITING_INPUT_IDLE_MINUTES is *probably* sitting idle at
// a prompt, but idleness alone can't distinguish "waiting for you" from
// "waiting on a long-running command" — there is no persisted OSC/status
// marker to disambiguate further (see db/activityDigest.ts).
export const ActivityCategorySchema = z.enum(["finished", "errored", "awaitingInput"]);

export const ActivityDigestEntrySchema = z.object({
  sessionId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  workspaceName: z.string(),
  machineId: z.string().uuid().nullable(),
  machineName: z.string().nullable(),
  category: ActivityCategorySchema,
  startedAt: z.string().datetime(),
  exitedAt: z.string().datetime().nullable(),
  exitCode: z.number().int().nullable(),
  lastEventAt: z.string().datetime().nullable(),
});

export type ActivityDigestQuery = z.infer<typeof ActivityDigestQuerySchema>;
export type ActivityCategory = z.infer<typeof ActivityCategorySchema>;
export type ActivityDigestEntry = z.infer<typeof ActivityDigestEntrySchema>;
