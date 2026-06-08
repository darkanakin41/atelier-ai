import { z } from "zod";
import { ProviderSchema } from "./connection.js";

// `query` is opaque to the core: the backend adapter for each provider validates its own params.
export const ListTicketsRequestSchema = z.object({
  connectionId: z.string().uuid(),
  query: z.record(z.unknown()),
});

export const GetTicketRequestSchema = z.object({
  connectionId: z.string().uuid(),
  id: z.string(),
});

export const BoardDescriptorSchema = z.object({
  connectionId: z.string().uuid(),
  provider: ProviderSchema,
  query: z.record(z.unknown()),
});

export type ListTicketsRequest = z.infer<typeof ListTicketsRequestSchema>;
export type GetTicketRequest = z.infer<typeof GetTicketRequestSchema>;
export type BoardDescriptor = z.infer<typeof BoardDescriptorSchema>;
