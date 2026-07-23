import { z } from "zod";
import { STATUS_EVENT_KINDS } from "./statusEvent.js";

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

// isController is computed server-side for THIS connection (its declared
// ?machineId= vs. the session's actual controller) rather than shipping the
// raw controllerMachineId to every watcher — the latter would hand any
// watcher exactly the value it needs to spoof ?machineId= and gain input
// access, defeating exclusive control entirely. ownerMachineId is likewise
// only ever populated when isController is true (it's needed to release
// control back to the owner); a non-controlling watcher always gets null.
// Shared by every server -> client frame that carries control state
// (backlog, controlChanged) so the two don't drift apart.
const ControlInfoSchema = z.object({
  isController: z.boolean(),
  ownerMachineId: z.string().uuid().nullable(),
});

export const PtyWatchBacklogMessageSchema = z.object({
  type: z.literal("backlog"),
  events: z.array(z.object({ ts: z.string(), data: z.string() })),
}).extend(ControlInfoSchema.shape);

export const PtyWatchChunkMessageSchema = z.object({
  type: z.literal("chunk"),
  ts: z.string(),
  data: z.string(),
});

export const PtyWatchClosedMessageSchema = z.object({
  type: z.literal("closed"),
});

// Sent to every watcher when a session's controllerMachineId changes, whether
// via take-control or the auto-revert-to-owner that fires when the current
// controller's watch connection drops.
export const PtyWatchControlChangedMessageSchema = z.object({
  type: z.literal("controlChanged"),
}).extend(ControlInfoSchema.shape);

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

// Server -> client frame on /sessions/:id/watch carrying an agent status
// event (started/blocked/done/tool), broadcast on the same channel/socket as
// PTY chunks so a watcher gets both terminal output and status from one
// connection — see ws/broadcast.ts's "statusEvent" notify kind.
export const PtyWatchStatusEventMessageSchema = z.object({
  type: z.literal("statusEvent"),
  eventId: z.number().int(),
  ts: z.string().datetime(),
  event: z.enum(STATUS_EVENT_KINDS),
  toolName: z.string().nullable(),
  toolTarget: z.string().nullable(),
});

export const PtyWatchMessageSchema = z.discriminatedUnion("type", [
  PtyWatchBacklogMessageSchema,
  PtyWatchChunkMessageSchema,
  PtyWatchClosedMessageSchema,
  PtyWatchControlChangedMessageSchema,
  PtyWatchControlDeniedSchema,
  PtyWatchStatusEventMessageSchema,
]);

export type PtyChunk = z.infer<typeof PtyChunkSchema>;
export type PtyEvent = z.infer<typeof PtyEventSchema>;
export type PtyWatchMessage = z.infer<typeof PtyWatchMessageSchema>;
export type PtyWatchInput = z.infer<typeof PtyWatchInputSchema>;
export type PtyWatchControlDenied = z.infer<typeof PtyWatchControlDeniedSchema>;
export type PtyWatchControlChangedMessage = z.infer<typeof PtyWatchControlChangedMessageSchema>;
export type PtyWatchStatusEventMessage = z.infer<typeof PtyWatchStatusEventMessageSchema>;
