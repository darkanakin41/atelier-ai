import { z } from "zod";

export const SessionSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  // Which machine's local PtyMap actually backs this session. Nullable at
  // the DB level (pre-3.0.0 rows have none); set once at creation, never
  // reassigned for the session's lifetime.
  ownerMachineId: z.string().uuid().nullable(),
  // Which machine may currently send input. Defaults to ownerMachineId at
  // creation, reassignable via the take-control flow.
  controllerMachineId: z.string().uuid().nullable(),
  startedAt: z.string().datetime(),
  exitedAt: z.string().datetime().nullable(),
  exitCode: z.number().int().nullable(),
});

// ownerMachineId/controllerMachineId are optional here (unlike the base
// schema) so callers that predate machine identity keep working; they
// default to null until the desktop client passes its paired machine id.
export const CreateSessionSchema = SessionSchema.pick({
  id: true,
  workspaceId: true,
}).extend({
  ownerMachineId: z.string().uuid().nullable().optional(),
  controllerMachineId: z.string().uuid().nullable().optional(),
});

export const CloseSessionSchema = z.object({
  exitCode: z.number().int().nullable(),
});

// Body of POST /sessions/:id/take-control — the requesting machine
// identifies itself since the backend has no auth layer to derive it from.
export const TakeControlRequestSchema = z.object({
  requestingMachineId: z.string().uuid(),
});

export type Session = z.infer<typeof SessionSchema>;
export type CreateSession = z.infer<typeof CreateSessionSchema>;
export type CloseSession = z.infer<typeof CloseSessionSchema>;
export type TakeControlRequest = z.infer<typeof TakeControlRequestSchema>;

// GET /sessions/search?q= — shared so the desktop client and backend route
// validate against the same shape.
export const SessionSearchQuerySchema = z.object({
  q: z.string().min(2),
});

export const SessionSearchResultSchema = z.object({
  sessionId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  snippet: z.string(),
});

export type SessionSearchQuery = z.infer<typeof SessionSearchQuerySchema>;
export type SessionSearchResult = z.infer<typeof SessionSearchResultSchema>;
