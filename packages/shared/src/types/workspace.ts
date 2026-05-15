import { z } from "zod";

export const WorkspaceSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  folder: z.string().min(1),
  agentId: z.string().min(1),
  remoteHost: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

// Client mints the UUID; id is required on create so the same ID is used locally and in the backend.
export const CreateWorkspaceSchema = WorkspaceSchema.omit({
  createdAt: true,
  updatedAt: true,
});

export const UpdateWorkspaceSchema = CreateWorkspaceSchema.omit({ id: true }).partial();

export type Workspace = z.infer<typeof WorkspaceSchema>;
export type CreateWorkspace = z.infer<typeof CreateWorkspaceSchema>;
export type UpdateWorkspace = z.infer<typeof UpdateWorkspaceSchema>;
