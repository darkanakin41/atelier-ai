import { z } from "zod";

export const SessionSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  startedAt: z.string().datetime(),
  exitedAt: z.string().datetime().nullable(),
  exitCode: z.number().int().nullable(),
});

export const CreateSessionSchema = SessionSchema.pick({
  id: true,
  workspaceId: true,
});

export const CloseSessionSchema = z.object({
  exitCode: z.number().int().nullable(),
});

export type Session = z.infer<typeof SessionSchema>;
export type CreateSession = z.infer<typeof CreateSessionSchema>;
export type CloseSession = z.infer<typeof CloseSessionSchema>;
