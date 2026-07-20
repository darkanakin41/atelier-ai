import { z } from "zod";
import type { Ticket, TicketRef, TicketComment, ListTicketsResponse } from "@atelier/shared";
import { buildJql, JiraQuerySchema } from "@atelier/shared";
import type { ConnectionContext, TicketConnector } from "./types.js";
import { adfToMarkdown } from "./adf.js";
import { safeFetch } from "./ssrf.js";

function jiraFetch(url: string, init: RequestInit): Promise<Response> {
  return safeFetch(url, init);
}

export { JiraQuerySchema };

type JiraQuery = z.infer<typeof JiraQuerySchema>;

interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    description: unknown;
    status: { name: string };
    assignee?: { displayName: string } | null;
    reporter?: { displayName: string } | null;
    labels: string[];
    parent?: { id: string; key: string; fields: { summary: string } } | null;
    subtasks?: Array<{ id: string; key: string; fields: { summary: string } }>;
    // customfield_10020 is the standard Jira Cloud sprint field ID (may vary on self-managed instances)
    customfield_10020?: Array<{ name: string; state: string }> | null;
  };
}

function authHeader(conn: ConnectionContext): string {
  if (!conn.email) throw new Error("Jira connector requires an email address in ConnectionContext");
  const creds = Buffer.from(`${conn.email}:${conn.token}`).toString("base64");
  return `Basic ${creds}`;
}

function resolveJql(q: JiraQuery): string {
  if (q.jql) return q.jql;
  return buildJql(q);
}

export function normalizeIssue(raw: JiraIssue, baseUrl: string): Ticket {
  const sprint =
    raw.fields.customfield_10020?.find((s) => s.state === "active") ??
    raw.fields.customfield_10020?.[0] ??
    null;
  return {
    id: raw.id,
    key: raw.key,
    title: raw.fields.summary,
    description: adfToMarkdown(raw.fields.description),
    status: raw.fields.status.name,
    url: `${baseUrl}/browse/${raw.key}`,
    assignee: raw.fields.assignee?.displayName ?? null,
    author: raw.fields.reporter?.displayName ?? null,
    milestone: sprint?.name ?? null,
    labels: raw.fields.labels,
    parent: raw.fields.parent
      ? { id: raw.fields.parent.id, key: raw.fields.parent.key, title: raw.fields.parent.fields.summary }
      : null,
    children: (raw.fields.subtasks ?? []).map(
      (s): TicketRef => ({ id: s.id, key: s.key, title: s.fields.summary }),
    ),
    comments: [],
  };
}

const ISSUE_FIELDS =
  "summary,description,status,assignee,reporter,labels,parent,subtasks,customfield_10020";

interface JiraCommentsResponse {
  comments: Array<{ id: string; body: unknown; author?: { displayName: string } | null; created: string }>;
}

async function getIssueComments(conn: ConnectionContext, id: string): Promise<TicketComment[]> {
  const res = await jiraFetch(`${conn.baseUrl}/rest/api/3/issue/${encodeURIComponent(id)}/comment?maxResults=100`, {
    headers: { Authorization: authHeader(conn), Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Jira API error: ${res.status} ${res.statusText}`);
  const data = (await res.json()) as JiraCommentsResponse;
  return data.comments.map((c) => ({
    id: c.id,
    author: c.author?.displayName ?? null,
    body: adfToMarkdown(c.body),
    createdAt: c.created,
  }));
}

export const jiraConnector: TicketConnector = {
  provider: "jira",

  validateQuery(params: unknown): JiraQuery {
    const q = JiraQuerySchema.parse(params);
    if (!resolveJql(q)) {
      throw new z.ZodError([{
        code: "custom",
        path: ["query"],
        message: "At least one filter field or JQL is required",
      }]);
    }
    return q;
  },

  async listTickets(conn: ConnectionContext, query: unknown, pageToken?: string): Promise<ListTicketsResponse> {
    const q = JiraQuerySchema.parse(query);
    const jql = resolveJql(q);
    const body: Record<string, unknown> = { jql, fields: ISSUE_FIELDS.split(","), maxResults: 50 };
    if (pageToken) body.nextPageToken = pageToken;
    const res = await jiraFetch(`${conn.baseUrl}/rest/api/3/search/jql`, {
      method: "POST",
      headers: {
        Authorization: authHeader(conn),
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Jira API error: ${res.status} ${res.statusText}`);
    const data = (await res.json()) as { issues: JiraIssue[]; isLast: boolean; nextPageToken?: string };
    return { tickets: data.issues.map((i) => normalizeIssue(i, conn.baseUrl)), nextPageToken: data.nextPageToken, isLast: data.isLast };
  },

  async getTicket(conn: ConnectionContext, id: string): Promise<Ticket> {
    const res = await jiraFetch(
      `${conn.baseUrl}/rest/api/3/issue/${encodeURIComponent(id)}?fields=${ISSUE_FIELDS}`,
      {
        headers: {
          Authorization: authHeader(conn),
          Accept: "application/json",
        },
      },
    );
    if (!res.ok) throw new Error(`Jira API error: ${res.status} ${res.statusText}`);
    const ticket = normalizeIssue((await res.json()) as JiraIssue, conn.baseUrl);
    ticket.comments = await getIssueComments(conn, id);
    return ticket;
  },

  async testConnection(conn: ConnectionContext): Promise<void> {
    const res = await jiraFetch(`${conn.baseUrl}/rest/api/3/myself`, {
      headers: {
        Authorization: authHeader(conn),
        Accept: "application/json",
      },
    });
    if (!res.ok) throw new Error(`Jira auth failed: ${res.status} ${res.statusText}`);
  },
};
