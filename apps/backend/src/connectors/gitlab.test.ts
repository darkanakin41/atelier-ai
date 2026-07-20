import { describe, it, expect, vi, afterEach } from "vitest";
import { gitlabConnector, normalizeIssue, GitLabQuerySchema } from "./gitlab.js";

const conn = { baseUrl: "https://gitlab.example.com", token: "glpat-secret" };

const rawIssue = {
  id: 991,
  iid: 42,
  project_id: 7,
  title: "Fix the bug",
  description: "Steps to reproduce",
  state: "opened",
  web_url: "https://gitlab.example.com/grp/proj/-/issues/42",
  labels: ["bug", "backend"],
  assignee: { username: "alice" },
  author: { username: "bob" },
  milestone: { title: "v1" },
  created_at: "2026-06-01T00:00:00.000Z",
  updated_at: "2026-06-02T00:00:00.000Z",
  references: { short: "#42" },
};

function mockFetch(...responses: Array<{ body: unknown; headers?: Record<string, string>; ok?: boolean; status?: number }>) {
  const fn = vi.fn();
  for (const r of responses) {
    fn.mockResolvedValueOnce({
      ok: r.ok ?? true,
      status: r.status ?? 200,
      json: async () => r.body,
      headers: new Headers(r.headers ?? {}),
    });
  }
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GitLabQuerySchema", () => {
  it("accepts a project-scoped query", () => {
    expect(GitLabQuerySchema.parse({ projectId: "7", state: "opened" })).toMatchObject({ projectId: "7" });
  });

  it("accepts a group-scoped query with labels", () => {
    expect(GitLabQuerySchema.parse({ groupId: "grp", labels: ["bug"] })).toMatchObject({ groupId: "grp" });
  });

  it("rejects a query with neither project nor group", () => {
    expect(() => GitLabQuerySchema.parse({ state: "opened" })).toThrow();
  });

  it("rejects a query with both project and group", () => {
    expect(() => GitLabQuerySchema.parse({ projectId: "7", groupId: "grp" })).toThrow();
  });

  it("rejects an unknown state", () => {
    expect(() => GitLabQuerySchema.parse({ projectId: "7", state: "pending" })).toThrow();
  });

  it("accepts a ticketNumber filter", () => {
    expect(
      GitLabQuerySchema.parse({ projectId: "7", ticketNumber: "39" }),
    ).toMatchObject({ projectId: "7", ticketNumber: "39" });
  });
});

describe("normalizeIssue", () => {
  it("maps a full GitLab issue to a normalized Ticket", () => {
    expect(normalizeIssue(rawIssue)).toEqual({
      id: "7/42",
      key: "#42",
      title: "Fix the bug",
      description: "Steps to reproduce",
      status: "opened",
      url: "https://gitlab.example.com/grp/proj/-/issues/42",
      assignee: "alice",
      author: "bob",
      milestone: "v1",
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-02T00:00:00.000Z",
      labels: ["bug", "backend"],
      parent: null,
      children: [],
      comments: [],
    });
  });

  it("yields null for an absent milestone, author, and timestamps", () => {
    const t = normalizeIssue({ ...rawIssue, author: undefined, milestone: undefined, created_at: undefined, updated_at: undefined });
    expect(t.milestone).toBeNull();
    expect(t.author).toBeNull();
    expect(t.createdAt).toBeNull();
    expect(t.updatedAt).toBeNull();
  });

  it("encodes project_id/iid into the opaque id (needed to fetch a single issue)", () => {
    expect(normalizeIssue(rawIssue).id).toBe("7/42");
  });

  it("defaults a missing description to an empty string", () => {
    expect(normalizeIssue({ ...rawIssue, description: null }).description).toBe("");
  });

  it("yields a null assignee when unassigned", () => {
    expect(normalizeIssue({ ...rawIssue, assignee: null }).assignee).toBeNull();
  });

  it("yields empty labels when none", () => {
    expect(normalizeIssue({ ...rawIssue, labels: undefined }).labels).toEqual([]);
  });

  it("falls back to #iid when references.short is absent", () => {
    expect(normalizeIssue({ ...rawIssue, references: undefined }).key).toBe("#42");
  });

  it("maps an epic to the parent ref", () => {
    const withEpic = { ...rawIssue, epic: { id: 3, iid: 5, title: "Epic title" } };
    expect(normalizeIssue(withEpic).parent).toEqual({ id: "3", key: "&5", title: "Epic title" });
  });
});

describe("gitlabConnector.listTickets", () => {
  it("fetches project issues with the token header and normalizes them", async () => {
    const fetchFn = mockFetch({ body: [rawIssue] });
    const result = await gitlabConnector.listTickets(conn, { projectId: "7", state: "opened" });

    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].key).toBe("#42");
    expect(result.isLast).toBe(true);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toContain("/api/v4/projects/7/issues");
    expect(url).toContain("state=opened");
    expect(init.headers["PRIVATE-TOKEN"]).toBe("glpat-secret");
  });

  it("targets the group issues endpoint for a group-scoped query", async () => {
    const fetchFn = mockFetch({ body: [] });
    await gitlabConnector.listTickets(conn, { groupId: "my-group" });
    expect(fetchFn.mock.calls[0][0]).toContain("/api/v4/groups/my-group/issues");
  });

  it("joins labels into a comma-separated param", async () => {
    const fetchFn = mockFetch({ body: [] });
    await gitlabConnector.listTickets(conn, { projectId: "7", labels: ["bug", "p1"] });
    expect(decodeURIComponent(fetchFn.mock.calls[0][0])).toContain("labels=bug,p1");
  });

  it("maps milestone, search, and assignee to their GitLab params", async () => {
    const fetchFn = mockFetch({ body: [] });
    await gitlabConnector.listTickets(conn, {
      projectId: "7",
      milestone: "v1",
      search: "crash",
      assignee: "alice",
    });
    const url = decodeURIComponent(fetchFn.mock.calls[0][0]);
    expect(url).toContain("milestone=v1");
    expect(url).toContain("search=crash");
    expect(url).toContain("assignee_username=alice");
  });

  it("returns nextPageToken from x-next-page header when not last page", async () => {
    mockFetch({ body: [rawIssue], headers: { "x-next-page": "2" } });
    const result = await gitlabConnector.listTickets(conn, { projectId: "7" });

    expect(result.tickets).toHaveLength(1);
    expect(result.nextPageToken).toBe("2");
    expect(result.isLast).toBe(false);
  });

  it("passes pageToken as the page query param", async () => {
    const fetchFn = mockFetch({ body: [], headers: { "x-next-page": "" } });
    await gitlabConnector.listTickets(conn, { projectId: "7" }, "3");
    expect(fetchFn.mock.calls[0][0]).toContain("page=3");
  });

  it("throws when the provider responds with an error status", async () => {
    mockFetch({ body: { message: "401 Unauthorized" }, ok: false, status: 401 });
    await expect(gitlabConnector.listTickets(conn, { projectId: "7" })).rejects.toThrow();
  });

  it("passes ticketNumber as iids[] query param", async () => {
    const fetchFn = mockFetch({ body: [] });
    await gitlabConnector.listTickets(conn, { projectId: "7", ticketNumber: "39" });
    const url = decodeURIComponent(fetchFn.mock.calls[0][0]);
    expect(url).toContain("iids[]=39");
  });

  it("does not follow a redirect to a private target and rejects instead", async () => {
    const fetchFn = mockFetch({
      body: { secret: "metadata" },
      ok: false,
      status: 302,
      headers: { location: "http://169.254.169.254/latest/meta-data" },
    });
    await expect(gitlabConnector.listTickets(conn, { projectId: "7" })).rejects.toThrow(/redirect/);
    expect(fetchFn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: "manual" }));
  });
});

describe("gitlabConnector.getTicket", () => {
  it("splits the opaque id and fetches the single issue", async () => {
    const fetchFn = mockFetch({ body: rawIssue }, { body: [] });
    const ticket = await gitlabConnector.getTicket(conn, "7/42");

    expect(ticket.id).toBe("7/42");
    expect(fetchFn.mock.calls[0][0]).toContain("/api/v4/projects/7/issues/42");
  });

  it("fetches notes and includes them as comments", async () => {
    const notes = [
      { id: 1, body: "First comment", author: { username: "alice" }, created_at: "2026-01-01T00:00:00.000Z", system: false },
    ];
    mockFetch({ body: rawIssue }, { body: notes });
    const ticket = await gitlabConnector.getTicket(conn, "7/42");

    expect(ticket.comments).toEqual([
      { id: "1", author: "alice", body: "First comment", createdAt: "2026-01-01T00:00:00.000Z" },
    ]);
  });

  it("calls the notes endpoint for the same project/iid", async () => {
    const fetchFn = mockFetch({ body: rawIssue }, { body: [] });
    await gitlabConnector.getTicket(conn, "7/42");
    expect(fetchFn.mock.calls[1][0]).toContain("/api/v4/projects/7/issues/42/notes");
  });

  it("requests notes ordered oldest-first to match Jira's comment ordering", async () => {
    const fetchFn = mockFetch({ body: rawIssue }, { body: [] });
    await gitlabConnector.getTicket(conn, "7/42");
    const url = decodeURIComponent(fetchFn.mock.calls[1][0]);
    expect(url).toContain("order_by=created_at");
    expect(url).toContain("sort=asc");
  });

  it("excludes system-generated notes", async () => {
    const notes = [
      { id: 1, body: "changed the description", author: { username: "bob" }, created_at: "2026-01-01T00:00:00.000Z", system: true },
      { id: 2, body: "A real comment", author: { username: "alice" }, created_at: "2026-01-02T00:00:00.000Z", system: false },
    ];
    mockFetch({ body: rawIssue }, { body: notes });
    const ticket = await gitlabConnector.getTicket(conn, "7/42");
    expect(ticket.comments).toHaveLength(1);
    expect(ticket.comments[0].body).toBe("A real comment");
  });

  it("yields a null author for a note with no author", async () => {
    mockFetch({ body: rawIssue }, { body: [{ id: 1, body: "x", created_at: null, system: false }] });
    const ticket = await gitlabConnector.getTicket(conn, "7/42");
    expect(ticket.comments[0].author).toBeNull();
    expect(ticket.comments[0].createdAt).toBeNull();
  });

  it("throws when the notes request fails", async () => {
    mockFetch({ body: rawIssue }, { body: { message: "500" }, ok: false, status: 500 });
    await expect(gitlabConnector.getTicket(conn, "7/42")).rejects.toThrow();
  });
});

describe("gitlabConnector.testConnection", () => {
  it("resolves when /user returns ok", async () => {
    mockFetch({ body: { id: 1, username: "alice" } });
    await expect(gitlabConnector.testConnection(conn)).resolves.toBeUndefined();
  });

  it("throws when /user is unauthorized", async () => {
    mockFetch({ body: { message: "401" }, ok: false, status: 401 });
    await expect(gitlabConnector.testConnection(conn)).rejects.toThrow();
  });
});

describe("gitlabConnector.validateQuery", () => {
  it("returns the parsed query for valid params", () => {
    expect(gitlabConnector.validateQuery({ projectId: "7" })).toMatchObject({ projectId: "7" });
  });

  it("throws for invalid params", () => {
    expect(() => gitlabConnector.validateQuery({})).toThrow();
  });
});
