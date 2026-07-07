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

export type PtyChunk = z.infer<typeof PtyChunkSchema>;
export type PtyEvent = z.infer<typeof PtyEventSchema>;
export type PtyWatchMessage = z.infer<typeof PtyWatchMessageSchema>;
