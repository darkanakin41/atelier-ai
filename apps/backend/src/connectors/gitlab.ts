import { z } from "zod";
import type { Ticket, TicketComment, ListTicketsResponse } from "@atelier/shared";
import type { ConnectionContext, TicketConnector } from "./types.js";
import { safeFetch } from "./ssrf.js";

export const GitLabQuerySchema = z
  .object({
    projectId: z.string().min(1).optional(),
    groupId: z.string().min(1).optional(),
    state: z.enum(["opened", "closed", "all"]).optional(),
    labels: z.array(z.string()).optional(),
    milestone: z.string().optional(),
    search: z.string().optional(),
    assignee: z.string().optional(),
    ticketNumber: z.string().optional(),
  })
  .refine((q) => Boolean(q.projectId) !== Boolean(q.groupId), {
    message: "exactly one of projectId or groupId is required",
  });

type GitLabQuery = z.infer<typeof GitLabQuerySchema>;

interface GitLabIssue {
  id: number;
  iid: number;
  project_id: number;
  title: string;
  description: string | null;
  state: string;
  web_url: string;
  labels?: string[];
  assignee?: { username: string } | null;
  author?: { username: string } | null;
  milestone?: { title: string } | null;
  created_at?: string;
  updated_at?: string;
  references?: { short: string };
  epic?: { id: number; iid: number; title: string } | null;
}

// The opaque id encodes project_id/iid because GitLab fetches a single issue by
// project + iid, not by global id.
export function normalizeIssue(raw: GitLabIssue): Ticket {
  return {
    id: `${raw.project_id}/${raw.iid}`,
    key: raw.references?.short ?? `#${raw.iid}`,
    title: raw.title,
    description: raw.description ?? "",
    status: raw.state,
    url: raw.web_url,
    assignee: raw.assignee?.username ?? null,
    author: raw.author?.username ?? null,
    milestone: raw.milestone?.title ?? null,
    createdAt: raw.created_at ?? null,
    updatedAt: raw.updated_at ?? null,
    labels: raw.labels ?? [],
    parent: raw.epic ? { id: String(raw.epic.id), key: `&${raw.epic.iid}`, title: raw.epic.title } : null,
    children: [],
    comments: [],
  };
}

const apiRoot = (baseUrl: string) => `${baseUrl.replace(/\/$/, "")}/api/v4`;

async function gitlabFetch(url: string, token: string): Promise<Response> {
  const res = await safeFetch(url, { headers: { "PRIVATE-TOKEN": token } });
  if (!res.ok) throw new Error(`GitLab request failed: ${res.status}`);
  return res;
}

interface GitLabNote {
  id: number;
  body: string;
  author?: { username: string } | null;
  created_at?: string | null;
  system: boolean;
}

async function getIssueNotes(conn: ConnectionContext, project: string, iid: string): Promise<TicketComment[]> {
  const params = new URLSearchParams({ order_by: "created_at", sort: "asc", per_page: "100" });
  const url = `${apiRoot(conn.baseUrl)}/projects/${encodeURIComponent(project)}/issues/${encodeURIComponent(iid)}/notes?${params.toString()}`;
  const res = await gitlabFetch(url, conn.token);
  const notes = (await res.json()) as GitLabNote[];
  return notes
    .filter((n) => !n.system)
    .map((n) => ({ id: String(n.id), author: n.author?.username ?? null, body: n.body, createdAt: n.created_at ?? null }));
}

function issuesEndpoint(baseUrl: string, q: GitLabQuery): string {
  const root = apiRoot(baseUrl);
  return q.projectId
    ? `${root}/projects/${encodeURIComponent(q.projectId)}/issues`
    : `${root}/groups/${encodeURIComponent(q.groupId!)}/issues`;
}

function queryParams(q: GitLabQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (q.state) p.set("state", q.state);
  if (q.labels?.length) p.set("labels", q.labels.join(","));
  if (q.milestone) p.set("milestone", q.milestone);
  if (q.search) p.set("search", q.search);
  if (q.assignee) p.set("assignee_username", q.assignee);
  if (q.ticketNumber) p.append("iids[]", q.ticketNumber);
  return p;
}

export const gitlabConnector: TicketConnector = {
  provider: "gitlab",

  validateQuery: (params) => GitLabQuerySchema.parse(params),

  async listTickets(conn: ConnectionContext, query: unknown, pageToken?: string): Promise<ListTicketsResponse> {
    const q = GitLabQuerySchema.parse(query);
    const endpoint = issuesEndpoint(conn.baseUrl, q);
    const params = queryParams(q);
    params.set("per_page", "100");
    params.set("page", pageToken ?? "1");

    const res = await gitlabFetch(`${endpoint}?${params.toString()}`, conn.token);
    const issues = (await res.json()) as GitLabIssue[];
    const nextPage = res.headers.get("x-next-page");
    const nextPageToken = nextPage && nextPage !== "" ? nextPage : undefined;
    return { tickets: issues.map(normalizeIssue), nextPageToken, isLast: !nextPageToken };
  },

  async getTicket(conn: ConnectionContext, id: string): Promise<Ticket> {
    const [project, iid] = String(id).split("/");
    const url = `${apiRoot(conn.baseUrl)}/projects/${encodeURIComponent(project)}/issues/${encodeURIComponent(iid)}`;
    const res = await gitlabFetch(url, conn.token);
    const ticket = normalizeIssue((await res.json()) as GitLabIssue);
    ticket.comments = await getIssueNotes(conn, project, iid);
    return ticket;
  },

  async testConnection(conn: ConnectionContext): Promise<void> {
    await gitlabFetch(`${apiRoot(conn.baseUrl)}/user`, conn.token);
  },
};
