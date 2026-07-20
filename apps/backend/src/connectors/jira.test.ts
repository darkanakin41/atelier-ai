import { describe, it, expect, vi, beforeEach } from "vitest";
import { jiraConnector, JiraQuerySchema, normalizeIssue } from "./jira.js";

const conn = { baseUrl: "https://myorg.atlassian.net", token: "token123", email: "user@example.com" };

// Minimal ADF doc for descriptions
const adfDoc = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Fix the bug" }] }],
};

const minimalIssue = {
  id: "10001",
  key: "FOO-1",
  fields: {
    summary: "My ticket",
    description: adfDoc,
    status: { name: "In Progress" },
    assignee: { displayName: "Alice" },
    reporter: { displayName: "Bob" },
    labels: ["frontend"],
    parent: null,
    subtasks: [],
    customfield_10020: [{ name: "Sprint 3", state: "active" }],
  },
};

beforeEach(() => { vi.restoreAllMocks(); });

describe("JiraQuerySchema", () => {
  it("accepts empty object", () => {
    expect(JiraQuerySchema.safeParse({}).success).toBe(true);
  });

  it("accepts guided fields", () => {
    expect(
      JiraQuerySchema.safeParse({ project: "FOO", status: "In Progress", labels: ["bug"] }).success,
    ).toBe(true);
  });

  it("accepts raw jql", () => {
    expect(JiraQuerySchema.safeParse({ jql: 'project = "FOO"' }).success).toBe(true);
  });

  it("rejects labels that is not an array", () => {
    expect(JiraQuerySchema.safeParse({ labels: "bug" }).success).toBe(false);
  });
});

describe("normalizeIssue", () => {
  it("maps core fields", () => {
    const ticket = normalizeIssue(minimalIssue, "https://myorg.atlassian.net");
    expect(ticket.id).toBe("10001");
    expect(ticket.key).toBe("FOO-1");
    expect(ticket.title).toBe("My ticket");
    expect(ticket.status).toBe("In Progress");
    expect(ticket.url).toBe("https://myorg.atlassian.net/browse/FOO-1");
    expect(ticket.assignee).toBe("Alice");
    expect(ticket.author).toBe("Bob");
    expect(ticket.labels).toEqual(["frontend"]);
  });

  it("converts ADF description to markdown", () => {
    const ticket = normalizeIssue(minimalIssue, "https://myorg.atlassian.net");
    expect(ticket.description).toBe("Fix the bug");
  });

  it("picks active sprint as milestone", () => {
    const ticket = normalizeIssue(minimalIssue, "https://myorg.atlassian.net");
    expect(ticket.milestone).toBe("Sprint 3");
  });

  it("falls back to first sprint when none active", () => {
    const issue = {
      ...minimalIssue,
      fields: {
        ...minimalIssue.fields,
        customfield_10020: [{ name: "Sprint 1", state: "closed" }],
      },
    };
    const ticket = normalizeIssue(issue, "https://myorg.atlassian.net");
    expect(ticket.milestone).toBe("Sprint 1");
  });

  it("sets milestone to null when no sprint", () => {
    const issue = {
      ...minimalIssue,
      fields: { ...minimalIssue.fields, customfield_10020: null },
    };
    expect(normalizeIssue(issue, conn.baseUrl).milestone).toBeNull();
  });

  it("maps parent to TicketRef", () => {
    const issue = {
      ...minimalIssue,
      fields: {
        ...minimalIssue.fields,
        parent: { id: "10000", key: "FOO-0", fields: { summary: "Epic" } },
      },
    };
    const ticket = normalizeIssue(issue, conn.baseUrl);
    expect(ticket.parent).toEqual({ id: "10000", key: "FOO-0", title: "Epic" });
  });

  it("maps subtasks to children", () => {
    const issue = {
      ...minimalIssue,
      fields: {
        ...minimalIssue.fields,
        subtasks: [{ id: "10002", key: "FOO-2", fields: { summary: "Sub" } }],
      },
    };
    const ticket = normalizeIssue(issue, conn.baseUrl);
    expect(ticket.children).toEqual([{ id: "10002", key: "FOO-2", title: "Sub" }]);
  });
});

describe("jiraConnector.listTickets", () => {

  it("calls POST /rest/api/3/search/jql with JQL from guided fields", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ issues: [minimalIssue], isLast: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const query = jiraConnector.validateQuery({ project: "FOO", status: "In Progress" });
    const result = await jiraConnector.listTickets(conn, query);
    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://myorg.atlassian.net/rest/api/3/search/jql");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string);
    expect(body.jql).toContain('project = "FOO"');
    expect(body.jql).toContain('status = "In Progress"');
    expect(body.nextPageToken).toBeUndefined();
    expect(result).toHaveProperty("tickets");
    expect(result).toHaveProperty("isLast");
    expect(result).toHaveProperty("nextPageToken");
  });

  it("uses raw jql when provided", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ issues: [], isLast: true }), { status: 200 }),
    );
    const query = jiraConnector.validateQuery({ jql: 'project = "BAR"' });
    await jiraConnector.listTickets(conn, query);
    const body = JSON.parse((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.jql).toBe('project = "BAR"');
  });

  it("returns a single page with isLast: true and no cursor", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ issues: [minimalIssue], isLast: true }), { status: 200 }),
    );
    const query = jiraConnector.validateQuery({ project: "FOO" });
    const result = await jiraConnector.listTickets(conn, query);
    expect(result.tickets).toHaveLength(1);
    expect(result.isLast).toBe(true);
    expect(result.nextPageToken).toBeUndefined();
  });

  it("passes pageToken as nextPageToken in the request body", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ issues: [], isLast: true }), { status: 200 }),
    );
    const query = jiraConnector.validateQuery({ project: "FOO" });
    await jiraConnector.listTickets(conn, query, "tok1");
    const body = JSON.parse((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.nextPageToken).toBe("tok1");
  });

  it("returns nextPageToken from response when not last page", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ issues: [minimalIssue], isLast: false, nextPageToken: "tok2" }), { status: 200 }),
    );
    const query = jiraConnector.validateQuery({ project: "FOO" });
    const result = await jiraConnector.listTickets(conn, query);
    expect(result.nextPageToken).toBe("tok2");
    expect(result.isLast).toBe(false);
  });

  it("throws on API error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("", { status: 500, statusText: "Internal Server Error" }),
    );
    const query = jiraConnector.validateQuery({ project: "FOO" });
    await expect(jiraConnector.listTickets(conn, query)).rejects.toThrow("500");
  });

  it("throws ZodError when no filter fields or JQL are provided", () => {
    expect(() => jiraConnector.validateQuery({})).toThrow("At least one filter field or JQL is required");
  });

  it("does not follow a redirect to a private target and rejects instead", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ secret: "metadata" }), {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data" },
      }),
    );
    const query = jiraConnector.validateQuery({ project: "FOO" });
    await expect(jiraConnector.listTickets(conn, query)).rejects.toThrow(/redirect/);
    expect(fetchSpy).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: "manual" }));
  });
});

describe("jiraConnector.getTicket", () => {
  it("calls GET /rest/api/3/issue/:key", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(minimalIssue), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ comments: [] }), { status: 200 }));
    const ticket = await jiraConnector.getTicket(conn, "FOO-1");
    expect(ticket.key).toBe("FOO-1");
    const [url] = fetchSpy.mock.calls[0] as [string];
    expect(url).toContain("/rest/api/3/issue/FOO-1");
    expect(url).toContain("fields=");
  });

  it("fetches comments and converts each ADF body to markdown", async () => {
    const commentsResponse = {
      comments: [
        { id: "1", author: { displayName: "Alice" }, created: "2026-01-01T00:00:00.000Z", body: adfDoc },
      ],
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(minimalIssue), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(commentsResponse), { status: 200 }));

    const ticket = await jiraConnector.getTicket(conn, "FOO-1");

    expect(ticket.comments).toEqual([
      { id: "1", author: "Alice", body: "Fix the bug", createdAt: "2026-01-01T00:00:00.000Z" },
    ]);
    expect(fetchSpy.mock.calls[1][0]).toContain("/rest/api/3/issue/FOO-1/comment");
  });

  it("yields a null author when the comment has none", async () => {
    const commentsResponse = { comments: [{ id: "1", created: "2026-01-01T00:00:00.000Z", body: adfDoc }] };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(minimalIssue), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(commentsResponse), { status: 200 }));

    const ticket = await jiraConnector.getTicket(conn, "FOO-1");
    expect(ticket.comments[0].author).toBeNull();
  });

  it("throws when the comments request fails", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(minimalIssue), { status: 200 }))
      .mockResolvedValueOnce(new Response("", { status: 500, statusText: "Internal Server Error" }));

    await expect(jiraConnector.getTicket(conn, "FOO-1")).rejects.toThrow("500");
  });

  it("throws on API error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("", { status: 404, statusText: "Not Found" }),
    );
    await expect(jiraConnector.getTicket(conn, "FOO-999")).rejects.toThrow("404");
  });
});

describe("jiraConnector — auth", () => {
  it("throws when email is missing from ConnectionContext", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("{}", { status: 200 }),
    );
    const noEmail = { baseUrl: "https://myorg.atlassian.net", token: "token123" };
    await expect(jiraConnector.testConnection(noEmail as any)).rejects.toThrow(
      "email",
    );
  });
});

describe("jiraConnector.testConnection", () => {
  it("resolves on 200", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 200 }));
    await expect(jiraConnector.testConnection(conn)).resolves.toBeUndefined();
  });

  it("throws on non-200", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("", { status: 401 }));
    await expect(jiraConnector.testConnection(conn)).rejects.toThrow();
  });
});
