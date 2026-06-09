import { z } from "zod";

export interface JiraGuidedQuery {
  project?: string;
  status?: string;
  assignee?: string;
  sprint?: string;
  labels?: string[];
  ticketKey?: string;
  jql?: string;
}

export const JiraQuerySchema = z.object({
  project: z.string().optional(),
  status: z.string().optional(),
  assignee: z.string().optional(),
  sprint: z.string().optional(),
  labels: z.array(z.string()).optional(),
  ticketKey: z.string().optional(),
  jql: z.string().optional(),
});

export function escapeJql(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function buildJql(query: JiraGuidedQuery): string {
  const clauses: string[] = [];
  if (query.project) clauses.push(`project = "${escapeJql(query.project)}"`);
  if (query.status) clauses.push(`status = "${escapeJql(query.status)}"`);
  if (query.assignee) clauses.push(`assignee = "${escapeJql(query.assignee)}"`);
  if (query.sprint) clauses.push(`sprint = "${escapeJql(query.sprint)}"`);
  if (query.labels?.length)
    clauses.push(`labels in (${query.labels.map((l) => `"${escapeJql(l)}"`).join(", ")})`);
  if (query.ticketKey) clauses.push(`issueKey = "${escapeJql(query.ticketKey)}"`);
  return clauses.join(" AND ");
}
