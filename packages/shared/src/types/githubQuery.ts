import { z } from "zod";

export const GitHubQuerySchema = z
  .object({
    owner: z.string().optional(),
    repo: z.string().optional(),
    org: z.string().optional(),
    state: z.enum(["open", "closed", "all"]).optional(),
    labels: z.array(z.string()).optional(),
    milestone: z.string().optional(),
    assignee: z.string().optional(),
    ticketNumber: z.string().optional(),
    search: z.string().optional(), // raw GitHub search qualifiers; same escape hatch as Jira's `jql`
  })
  .refine((q) => Boolean(q.owner && q.repo) !== Boolean(q.org), {
    message: "exactly one of (owner + repo) or org is required",
  });

export type GitHubGuidedQuery = z.infer<typeof GitHubQuerySchema>;

function escapeQualifier(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

// Builds a GitHub search-qualifier string from guided fields. Used by the backend
// (org-mode search) and the frontend (to pre-populate the raw-search textarea when
// switching from guided to raw mode) — same role as Jira's buildJql.
export function buildGitHubSearch(query: GitHubGuidedQuery): string {
  const clauses: string[] = ["is:issue"];
  if (query.org) clauses.push(`org:"${escapeQualifier(query.org)}"`);
  if (query.state && query.state !== "all") clauses.push(`is:${query.state}`);
  if (query.labels?.length) clauses.push(...query.labels.map((l) => `label:"${escapeQualifier(l)}"`));
  if (query.milestone) clauses.push(`milestone:"${escapeQualifier(query.milestone)}"`);
  if (query.assignee) clauses.push(`assignee:"${escapeQualifier(query.assignee)}"`);
  // GitHub search has no cross-repo issue-number qualifier; fall back to a quoted free-text term.
  if (query.ticketNumber) clauses.push(`"${escapeQualifier(query.ticketNumber)}"`);
  return clauses.join(" ");
}
