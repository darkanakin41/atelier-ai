import { z } from "zod";

export const WorkspaceSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  folder: z.string().min(1),
  agentId: z.string().min(1),
  remoteHost: z.string().nullable(),
  // Which paired machine's filesystem this workspace's folder lives on. Null
  // for remoteHost workspaces (launchable from any machine via SSH) and,
  // transitionally, for workspaces created before machine pairing existed.
  homeMachineId: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

// Client mints the UUID; id is required on create so the same ID is used locally and in the backend.
// homeMachineId is optional on create (unlike the base schema) so existing
// callers that predate machine pairing keep working; it defaults to null.
export const CreateWorkspaceSchema = WorkspaceSchema.omit({
  createdAt: true,
  updatedAt: true,
}).extend({
  homeMachineId: z.string().uuid().nullable().optional(),
});

export const UpdateWorkspaceSchema = CreateWorkspaceSchema.omit({ id: true }).partial();

export type Workspace = z.infer<typeof WorkspaceSchema>;
export type CreateWorkspace = z.infer<typeof CreateWorkspaceSchema>;
export type UpdateWorkspace = z.infer<typeof UpdateWorkspaceSchema>;
