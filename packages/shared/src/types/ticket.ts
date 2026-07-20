import { z } from "zod";

export const TicketRefSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
});

export const TicketCommentSchema = z.object({
  id: z.string(),
  author: z.string().nullable(),
  body: z.string(),
  createdAt: z.string().nullable(),
});

export const TicketSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  description: z.string(),
  status: z.string(),
  url: z.string().url(),
  assignee: z.string().nullish(),
  author: z.string().nullish(),
  milestone: z.string().nullish(),
  createdAt: z.string().nullish(),
  updatedAt: z.string().nullish(),
  labels: z.array(z.string()),
  parent: TicketRefSchema.nullish(),
  children: z.array(TicketRefSchema),
  comments: z.array(TicketCommentSchema).default([]),
});

export type TicketRef = z.infer<typeof TicketRefSchema>;
export type TicketComment = z.infer<typeof TicketCommentSchema>;
export type Ticket = z.infer<typeof TicketSchema>;
