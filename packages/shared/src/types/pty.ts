import { z } from "zod";

export const PtyChunkSchema = z.object({
  ts: z.number().int().positive(),
  data: z.string(),
});

export const PtyEventSchema = z.object({
  id: z.number().int(),
  sessionId: z.string().uuid(),
  ts: z.string().datetime(),
  data: z.string(),
});

export const PtyWatchBacklogMessageSchema = z.object({
  type: z.literal("backlog"),
  events: z.array(z.object({ ts: z.string(), data: z.string() })),
});

export const PtyWatchChunkMessageSchema = z.object({
  type: z.literal("chunk"),
  ts: z.string(),
  data: z.string(),
});

export const PtyWatchClosedMessageSchema = z.object({
  type: z.literal("closed"),
});

export const PtyWatchMessageSchema = z.discriminatedUnion("type", [
  PtyWatchBacklogMessageSchema,
  PtyWatchChunkMessageSchema,
  PtyWatchClosedMessageSchema,
]);

// Client -> server frame on /sessions/:id/watch (only valid when the sender
// is the session's current controller). Kept separate from
// PtyWatchMessageSchema, which is server -> client only.
export const PtyWatchInputSchema = z.object({
  type: z.literal("input"),
  data: z.string(),
});

// Server -> client frame on /sessions/:id/watch, sent when a non-controller
// sends an input frame.
export const PtyWatchControlDeniedSchema = z.object({
  type: z.literal("controlDenied"),
});

export type PtyChunk = z.infer<typeof PtyChunkSchema>;
export type PtyEvent = z.infer<typeof PtyEventSchema>;
export type PtyWatchMessage = z.infer<typeof PtyWatchMessageSchema>;
export type PtyWatchInput = z.infer<typeof PtyWatchInputSchema>;
export type PtyWatchControlDenied = z.infer<typeof PtyWatchControlDeniedSchema>;
