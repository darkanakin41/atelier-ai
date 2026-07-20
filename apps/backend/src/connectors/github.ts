import { z } from "zod";
import type { Ticket, TicketRef, TicketComment, ListTicketsResponse } from "@atelier/shared";
import { GitHubQuerySchema, buildGitHubSearch } from "@atelier/shared";
import type { ConnectionContext, TicketConnector } from "./types.js";
import { safeFetch } from "./ssrf.js";

export { GitHubQuerySchema };

type GitHubQuery = z.infer<typeof GitHubQuerySchema>;

const API_ROOT = "https://api.github.com";
const API_VERSION = "2026-03-10";

interface GitHubIssue {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: string;
  html_url: string;
  user?: { login: string } | null;
  assignee?: { login: string } | null;
  labels?: Array<{ name: string } | string>;
  milestone?: { title: string } | null;
  pull_request?: unknown;
  repository_url?: string;
  created_at?: string;
  updated_at?: string;
}

function githubHeaders(conn: ConnectionContext): Record<string, string> {
  return {
    Authorization: `Bearer ${conn.token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
  };
}

function isPullRequest(issue: GitHubIssue): boolean {
  return issue.pull_request != null;
}

function parseNextPage(linkHeader: string | null): string | undefined {
  if (!linkHeader) return undefined;
  const next = linkHeader.split(",").find((part) => part.includes('rel="next"'));
  if (!next) return undefined;
  const match = next.match(/<([^>]+)>/);
  if (!match) return undefined;
  return new URL(match[1]).searchParams.get("page") ?? undefined;
}

export function normalizeIssue(raw: GitHubIssue, owner: string, repo: string): Ticket {
  return {
    id: `${owner}/${repo}/${raw.number}`,
    key: `${owner}/${repo}#${raw.number}`,
    title: raw.title,
    description: raw.body ?? "",
    status: raw.state,
    url: raw.html_url,
    assignee: raw.assignee?.login ?? null,
    author: raw.user?.login ?? null,
    milestone: raw.milestone?.title ?? null,
    createdAt: raw.created_at ?? null,
    updatedAt: raw.updated_at ?? null,
    labels: (raw.labels ?? []).map((l) => (typeof l === "string" ? l : l.name)),
    parent: null,
    children: [],
    comments: [],
  };
}

function toTicketRef(raw: GitHubIssue): TicketRef {
  return { id: String(raw.number), key: `#${raw.number}`, title: raw.title };
}

function issuePath(owner: string, repo: string, number?: string): string {
  const base = `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`;
  return number ? `${base}/${encodeURIComponent(number)}` : base;
}

async function githubFetch(url: string, conn: ConnectionContext): Promise<Response> {
  const res = await safeFetch(url, { headers: githubHeaders(conn) });
  if (!res.ok) throw new Error(`GitHub API error: ${res.status} ${res.statusText}`);
  return res;
}

async function getTicketByRef(conn: ConnectionContext, owner: string, repo: string, number: string): Promise<Ticket> {
  const res = await githubFetch(`${API_ROOT}/${issuePath(owner, repo, number)}`, conn);
  const issue = (await res.json()) as GitHubIssue;
  const ticket = normalizeIssue(issue, owner, repo);
  const [parent, children, comments] = await Promise.all([
    fetchParent(conn, owner, repo, number),
    fetchSubIssues(conn, owner, repo, number),
    fetchComments(conn, owner, repo, number),
  ]);
  return { ...ticket, parent, children, comments };
}

interface GitHubComment {
  id: number;
  user?: { login: string } | null;
  body: string | null;
  created_at?: string | null;
}

async function fetchComments(conn: ConnectionContext, owner: string, repo: string, number: string): Promise<TicketComment[]> {
  const res = await githubFetch(`${API_ROOT}/${issuePath(owner, repo, number)}/comments?per_page=100`, conn);
  const comments = (await res.json()) as GitHubComment[];
  return comments.map((c) => ({
    id: String(c.id),
    author: c.user?.login ?? null,
    body: c.body ?? "",
    createdAt: c.created_at ?? null,
  }));
}

async function fetchParent(conn: ConnectionContext, owner: string, repo: string, number: string): Promise<TicketRef | null> {
  const res = await safeFetch(`${API_ROOT}/${issuePath(owner, repo, number)}/parent`, { headers: githubHeaders(conn) });
  if (!res.ok) return null; // 404/410: no parent, or sub-issues not enabled for this repo
  return toTicketRef((await res.json()) as GitHubIssue);
}

async function fetchSubIssues(conn: ConnectionContext, owner: string, repo: string, number: string): Promise<TicketRef[]> {
  const res = await safeFetch(`${API_ROOT}/${issuePath(owner, repo, number)}/sub_issues`, { headers: githubHeaders(conn) });
  if (!res.ok) return [];
  return ((await res.json()) as GitHubIssue[]).map(toTicketRef);
}

async function listRepoIssues(conn: ConnectionContext, q: GitHubQuery, pageToken?: string): Promise<ListTicketsResponse> {
  if (q.ticketNumber) {
    const ticket = await getTicketByRef(conn, q.owner!, q.repo!, q.ticketNumber);
    return { tickets: [ticket], isLast: true };
  }

  const params = new URLSearchParams();
  params.set("state", q.state ?? "all");
  if (q.labels?.length) params.set("labels", q.labels.join(","));
  if (q.milestone) params.set("milestone", q.milestone);
  if (q.assignee) params.set("assignee", q.assignee);
  params.set("per_page", "50");
  params.set("page", pageToken ?? "1");

  const res = await githubFetch(`${API_ROOT}/${issuePath(q.owner!, q.repo!)}?${params}`, conn);
  const issues = (await res.json()) as GitHubIssue[];
  const nextPageToken = parseNextPage(res.headers.get("link"));
  return {
    tickets: issues.filter((i) => !isPullRequest(i)).map((i) => normalizeIssue(i, q.owner!, q.repo!)),
    nextPageToken,
    isLast: !nextPageToken,
  };
}

function resolveSearch(q: GitHubQuery): string {
  return q.search ?? buildGitHubSearch(q);
}

async function searchOrgIssues(conn: ConnectionContext, q: GitHubQuery, pageToken?: string): Promise<ListTicketsResponse> {
  const page = Number(pageToken ?? "1");
  const searchStr = resolveSearch(q);
  const params = new URLSearchParams({ per_page: "50", page: String(page) });
  const url = `${API_ROOT}/search/issues?q=${encodeURIComponent(searchStr)}&${params}`;
  const res = await githubFetch(url, conn);
  const data = (await res.json()) as { items: GitHubIssue[]; total_count: number };
  const seen = page * 50;
  const isLast = seen >= data.total_count || seen >= 1000; // GitHub search caps at 1000 total results
  return {
    tickets: data.items
      .filter((i) => !isPullRequest(i))
      .map((i) => {
        const [owner, repo] = (i.repository_url ?? "").split("/").slice(-2);
        if (!owner || !repo) return null; // defensive: GitHub search always populates repository_url
        return normalizeIssue(i, owner, repo);
      })
      .filter((t): t is Ticket => t !== null),
    nextPageToken: isLast ? undefined : String(page + 1),
    isLast,
  };
}

export const githubConnector: TicketConnector = {
  provider: "github",

  validateQuery(params: unknown): GitHubQuery {
    return GitHubQuerySchema.parse(params);
  },

  async listTickets(conn: ConnectionContext, query: unknown, pageToken?: string): Promise<ListTicketsResponse> {
    const q = GitHubQuerySchema.parse(query);
    return q.org ? searchOrgIssues(conn, q, pageToken) : listRepoIssues(conn, q, pageToken);
  },

  async getTicket(conn: ConnectionContext, id: string): Promise<Ticket> {
    const [owner, repo, number] = String(id).split("/");
    return getTicketByRef(conn, owner, repo, number);
  },

  async testConnection(conn: ConnectionContext): Promise<void> {
    await githubFetch(`${API_ROOT}/user`, conn);
  },
};
