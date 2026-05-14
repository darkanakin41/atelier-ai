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

export type PtyChunk = z.infer<typeof PtyChunkSchema>;
export type PtyEvent = z.infer<typeof PtyEventSchema>;
