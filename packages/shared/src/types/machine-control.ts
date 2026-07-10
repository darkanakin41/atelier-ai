import { z } from "zod";

// Commands the backend pushes down a machine's /machines/:id/control socket.
export const LaunchWorkspaceCommandSchema = z.object({
  type: z.literal("launchWorkspace"),
  requestId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  requestingMachineId: z.string().uuid(),
});

export const WriteInputCommandSchema = z.object({
  type: z.literal("writeInput"),
  sessionId: z.string().uuid(),
  data: z.string(),
});

export const ResizeCommandSchema = z.object({
  type: z.literal("resize"),
  sessionId: z.string().uuid(),
  rows: z.number().int().positive(),
  cols: z.number().int().positive(),
});

export const KillSessionCommandSchema = z.object({
  type: z.literal("killSession"),
  sessionId: z.string().uuid(),
});

export const MachineControlCommandSchema = z.discriminatedUnion("type", [
  LaunchWorkspaceCommandSchema,
  WriteInputCommandSchema,
  ResizeCommandSchema,
  KillSessionCommandSchema,
]);

// Events a machine sends back up its control socket in response to a command.
export const LaunchAckSchema = z.object({
  type: z.literal("launchAck"),
  requestId: z.string().uuid(),
  sessionId: z.string().uuid(),
});

export const LaunchErrorSchema = z.object({
  type: z.literal("launchError"),
  requestId: z.string().uuid(),
  message: z.string(),
});

export const MachineControlEventSchema = z.discriminatedUnion("type", [
  LaunchAckSchema,
  LaunchErrorSchema,
]);

// Body of POST /workspaces/:id/relay-launch — the requesting machine
// identifies itself since the backend has no auth layer to derive it from.
export const RelayLaunchRequestSchema = z.object({
  requestingMachineId: z.string().uuid(),
});

export type MachineControlCommand = z.infer<typeof MachineControlCommandSchema>;
export type MachineControlEvent = z.infer<typeof MachineControlEventSchema>;
export type RelayLaunchRequest = z.infer<typeof RelayLaunchRequestSchema>;
