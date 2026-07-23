import { z } from "zod";

export const STATUS_EVENT_KINDS = ["started", "done", "blocked", "tool"] as const;
export type StatusEventKind = (typeof STATUS_EVENT_KINDS)[number];

// Body of POST /sessions/:id/status-event — sent by the installed Claude Code
// hook (local or remote) when a status event fires. Mirrors the local JSONL
// line shape written by status_hooks.rs/parsed by status_watch.rs, so both
// delivery paths carry the same fields.
export const StatusEventBodySchema = z.object({
  event: z.enum(STATUS_EVENT_KINDS),
  ts: z.number().int().positive(),
  toolName: z.string().optional(),
  toolTarget: z.string().optional(),
});

// Persisted/broadcast shape, mirroring PtyEventSchema's id + sessionId + ISO ts.
export const StatusEventSchema = z.object({
  id: z.number().int(),
  sessionId: z.string().uuid(),
  ts: z.string().datetime(),
  event: z.enum(STATUS_EVENT_KINDS),
  toolName: z.string().nullable(),
  toolTarget: z.string().nullable(),
});

export type StatusEventBody = z.infer<typeof StatusEventBodySchema>;
export type StatusEvent = z.infer<typeof StatusEventSchema>;
