import { z } from "zod";

export const ProviderSchema = z.enum(["gitlab", "jira", "github"]);

export const ConnectionSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  provider: ProviderSchema,
  baseUrl: z.string().url(),
  email: z.string().email().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

// Client mints the UUID; id is required on create so the same ID is used locally and in the backend.
// The token is write-only: accepted on create/update but never present on the returned ConnectionSchema.
export const CreateConnectionSchema = ConnectionSchema.omit({
  createdAt: true,
  updatedAt: true,
}).extend({
  token: z.string().min(1),
});

export const UpdateConnectionSchema = CreateConnectionSchema.omit({ id: true }).partial();

export type Provider = z.infer<typeof ProviderSchema>;
export type Connection = z.infer<typeof ConnectionSchema>;
export type CreateConnection = z.infer<typeof CreateConnectionSchema>;
export type UpdateConnection = z.infer<typeof UpdateConnectionSchema>;
