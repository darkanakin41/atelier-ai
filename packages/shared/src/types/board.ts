import { z } from "zod";
import { ProviderSchema } from "./connection.js";
import { TicketSchema } from "./ticket.js";

// `query` is opaque to the core: the backend adapter for each provider validates its own params.
export const ListTicketsRequestSchema = z.object({
  connectionId: z.string().uuid(),
  query: z.record(z.string(), z.unknown()),
  pageToken: z.string().optional(),
});

export const GetTicketRequestSchema = z.object({
  connectionId: z.string().uuid(),
  id: z.string(),
});

export const BoardDescriptorSchema = z.object({
  connectionId: z.string().uuid(),
  provider: ProviderSchema,
  query: z.record(z.string(), z.unknown()),
});

export const ListTicketsResponseSchema = z.object({
  tickets: z.array(TicketSchema),
  nextPageToken: z.string().optional(),
  isLast: z.boolean(),
});

export type ListTicketsRequest = z.infer<typeof ListTicketsRequestSchema>;
export type GetTicketRequest = z.infer<typeof GetTicketRequestSchema>;
export type BoardDescriptor = z.infer<typeof BoardDescriptorSchema>;
export type ListTicketsResponse = z.infer<typeof ListTicketsResponseSchema>;
