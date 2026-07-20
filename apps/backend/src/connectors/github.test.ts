import { describe, it, expect, vi, afterEach } from "vitest";
import { githubConnector, normalizeIssue, GitHubQuerySchema } from "./github.js";

const conn = { baseUrl: "https://ignored.example.com", token: "ghp_secret" };

const rawIssue = {
  id: 991,
  number: 42,
  title: "Fix the bug",
  body: "Steps to reproduce",
  state: "open",
  html_url: "https://github.com/acme/widgets/issues/42",
  labels: [{ name: "bug" }, { name: "backend" }],
  assignee: { login: "alice" },
  user: { login: "bob" },
  milestone: { title: "v1" },
};

function mockFetch(...responses: Array<{ body: unknown; headers?: Record<string, string>; ok?: boolean; status?: number }>) {
  const fn = vi.fn();
  for (const r of responses) {
    fn.mockResolvedValueOnce({
      ok: r.ok ?? true,
      status: r.status ?? 200,
      statusText: "",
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

describe("GitHubQuerySchema", () => {
  it("accepts a repo-scoped query", () => {
    expect(GitHubQuerySchema.parse({ owner: "acme", repo: "widgets" })).toMatchObject({ owner: "acme", repo: "widgets" });
  });

  it("rejects a query with neither owner+repo nor org", () => {
    expect(() => GitHubQuerySchema.parse({})).toThrow();
  });
});

describe("normalizeIssue", () => {
  it("maps a full GitHub issue to a normalized Ticket", () => {
    expect(normalizeIssue(rawIssue, "acme", "widgets")).toEqual({
      id: "acme/widgets/42",
      key: "acme/widgets#42",
      title: "Fix the bug",
      description: "Steps to reproduce",
      status: "open",
      url: "https://github.com/acme/widgets/issues/42",
      assignee: "alice",
      author: "bob",
      milestone: "v1",
      createdAt: null,
      updatedAt: null,
      labels: ["bug", "backend"],
      parent: null,
      children: [],
      comments: [],
    });
  });

  it("maps created_at/updated_at timestamps onto the ticket", () => {
    const ticket = normalizeIssue(
      { ...rawIssue, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-02-02T00:00:00Z" },
      "acme",
      "widgets",
    );
    expect(ticket.createdAt).toBe("2026-01-01T00:00:00Z");
    expect(ticket.updatedAt).toBe("2026-02-02T00:00:00Z");
  });

  it("yields null timestamps when created_at/updated_at are absent", () => {
    const ticket = normalizeIssue(rawIssue, "acme", "widgets");
    expect(ticket.createdAt).toBeNull();
    expect(ticket.updatedAt).toBeNull();
  });

  it("defaults a missing body to an empty string", () => {
    expect(normalizeIssue({ ...rawIssue, body: null }, "acme", "widgets").description).toBe("");
  });

  it("yields a null assignee when unassigned", () => {
    expect(normalizeIssue({ ...rawIssue, assignee: null }, "acme", "widgets").assignee).toBeNull();
  });

  it("yields a null milestone when absent", () => {
    expect(normalizeIssue({ ...rawIssue, milestone: null }, "acme", "widgets").milestone).toBeNull();
  });

  it("yields empty labels when none", () => {
    expect(normalizeIssue({ ...rawIssue, labels: undefined }, "acme", "widgets").labels).toEqual([]);
  });

  it("encodes owner/repo/number into the opaque id", () => {
    expect(normalizeIssue(rawIssue, "acme", "widgets").id).toBe("acme/widgets/42");
  });
});

describe("githubConnector.listTickets (repo mode)", () => {
  it("fetches repo issues with the bearer token and required headers", async () => {
    const fetchFn = mockFetch({ body: [rawIssue] });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets", state: "open" });

    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].key).toBe("acme/widgets#42");
    expect(result.isLast).toBe(true);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toContain("/repos/acme/widgets/issues");
    expect(url).toContain("state=open");
    expect(init.headers.Authorization).toBe("Bearer ghp_secret");
    expect(init.headers.Accept).toBe("application/vnd.github+json");
    expect(init.headers["X-GitHub-Api-Version"]).toBe("2026-03-10");
  });

  it("filters out pull requests from the issues list", async () => {
    mockFetch({ body: [rawIssue, { ...rawIssue, number: 43, pull_request: {} }] });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" });
    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].key).toBe("acme/widgets#42");
  });

  it("defaults state to 'all' when unspecified (GitHub defaults to open otherwise)", async () => {
    const fetchFn = mockFetch({ body: [] });
    await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" });
    expect(fetchFn.mock.calls[0][0]).toContain("state=all");
  });

  it("joins labels into a comma-separated param", async () => {
    const fetchFn = mockFetch({ body: [] });
    await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets", labels: ["bug", "p1"] });
    expect(decodeURIComponent(fetchFn.mock.calls[0][0])).toContain("labels=bug,p1");
  });

  it("maps milestone and assignee to their GitHub params", async () => {
    const fetchFn = mockFetch({ body: [] });
    await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets", milestone: "v1", assignee: "alice" });
    const url = decodeURIComponent(fetchFn.mock.calls[0][0]);
    expect(url).toContain("milestone=v1");
    expect(url).toContain("assignee=alice");
  });

  it("returns nextPageToken parsed from the Link response header", async () => {
    mockFetch({
      body: [rawIssue],
      headers: { link: '<https://api.github.com/repos/acme/widgets/issues?page=2>; rel="next"' },
    });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" });
    expect(result.nextPageToken).toBe("2");
    expect(result.isLast).toBe(false);
  });

  it("reports isLast: true when the Link header has no next page", async () => {
    mockFetch({ body: [rawIssue] });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" });
    expect(result.isLast).toBe(true);
    expect(result.nextPageToken).toBeUndefined();
  });

  it("treats a Link header with rel=\"next\" but no <...> URL segment as having no next page", async () => {
    mockFetch({ body: [rawIssue], headers: { link: 'rel="next"' } });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" });
    expect(result.nextPageToken).toBeUndefined();
    expect(result.isLast).toBe(true);
  });

  it("passes pageToken as the page query param", async () => {
    const fetchFn = mockFetch({ body: [] });
    await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" }, "3");
    expect(fetchFn.mock.calls[0][0]).toContain("page=3");
  });

  it("fetches a single issue directly when ticketNumber is set, skipping the list endpoint", async () => {
    const fetchFn = mockFetch({ body: rawIssue }, { body: null, ok: false, status: 404 }, { body: null, ok: false, status: 404 }, { body: [] });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets", ticketNumber: "42" });
    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].key).toBe("acme/widgets#42");
    expect(result.isLast).toBe(true);
    expect(fetchFn.mock.calls[0][0]).toContain("/repos/acme/widgets/issues/42");
  });

  it("throws when the provider responds with an error status", async () => {
    mockFetch({ body: { message: "Bad credentials" }, ok: false, status: 401 });
    await expect(githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" })).rejects.toThrow();
  });

  it("percent-encodes owner/repo segments containing characters that would reshape the URL path", async () => {
    const fetchFn = mockFetch({ body: [] });
    await githubConnector.listTickets(conn, { owner: "acme org", repo: "wid/gets" });
    const url = fetchFn.mock.calls[0][0];
    expect(url).toContain("/repos/acme%20org/wid%2Fgets/issues");
    expect(url).not.toContain("/repos/acme org/wid/gets/issues");
  });

  it("does not follow a redirect to a private target and rejects instead", async () => {
    const fetchFn = mockFetch({
      body: { secret: "metadata" },
      ok: false,
      status: 302,
      headers: { location: "http://169.254.169.254/latest/meta-data" },
    });
    await expect(githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" })).rejects.toThrow(/redirect/);
    expect(fetchFn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: "manual" }));
  });
});

describe("githubConnector.getTicket", () => {
  it("splits the opaque id and fetches the single issue, with empty parent/children when neither endpoint returns data", async () => {
    mockFetch(
      { body: rawIssue },
      { body: null, ok: false, status: 404 },
      { body: null, ok: false, status: 404 },
      { body: [] },
    );
    const ticket = await githubConnector.getTicket(conn, "acme/widgets/42");
    expect(ticket.id).toBe("acme/widgets/42");
    expect(ticket.parent).toBeNull();
    expect(ticket.children).toEqual([]);
    expect(ticket.comments).toEqual([]);
  });

  it("percent-encodes a repo segment containing a space instead of leaving it raw in the path", async () => {
    const fetchFn = mockFetch(
      { body: rawIssue },
      { body: null, ok: false, status: 404 },
      { body: null, ok: false, status: 404 },
      { body: [] },
    );
    await githubConnector.getTicket(conn, "acme/wide gets/42");
    const url = fetchFn.mock.calls[0][0];
    expect(url).toContain("/repos/acme/wide%20gets/issues/42");
    expect(url).not.toContain("/repos/acme/wide gets/issues/42");
  });

  it("fetches comments and includes them on the ticket", async () => {
    const comments = [
      { id: 501, user: { login: "alice" }, body: "First comment", created_at: "2026-01-01T00:00:00.000Z" },
    ];
    mockFetch(
      { body: rawIssue },
      { body: null, ok: false, status: 404 },
      { body: null, ok: false, status: 404 },
      { body: comments },
    );
    const ticket = await githubConnector.getTicket(conn, "acme/widgets/42");
    expect(ticket.comments).toEqual([
      { id: "501", author: "alice", body: "First comment", createdAt: "2026-01-01T00:00:00.000Z" },
    ]);
  });

  it("calls the comments endpoint for the same owner/repo/number", async () => {
    const fetchFn = mockFetch(
      { body: rawIssue },
      { body: null, ok: false, status: 404 },
      { body: null, ok: false, status: 404 },
      { body: [] },
    );
    await githubConnector.getTicket(conn, "acme/widgets/42");
    const commentsCall = fetchFn.mock.calls.find(([url]) => String(url).includes("/comments"));
    expect(commentsCall?.[0]).toContain("/repos/acme/widgets/issues/42/comments");
  });

  it("yields a null author for a comment with no user", async () => {
    mockFetch(
      { body: rawIssue },
      { body: null, ok: false, status: 404 },
      { body: null, ok: false, status: 404 },
      { body: [{ id: 1, body: "x", created_at: null }] },
    );
    const ticket = await githubConnector.getTicket(conn, "acme/widgets/42");
    expect(ticket.comments[0].author).toBeNull();
    expect(ticket.comments[0].createdAt).toBeNull();
  });

  it("defaults a comment with a null body to an empty string", async () => {
    mockFetch(
      { body: rawIssue },
      { body: null, ok: false, status: 404 },
      { body: null, ok: false, status: 404 },
      { body: [{ id: 1, user: { login: "alice" }, body: null, created_at: "2026-01-01T00:00:00.000Z" }] },
    );
    const ticket = await githubConnector.getTicket(conn, "acme/widgets/42");
    expect(ticket.comments[0].body).toBe("");
  });

  it("maps multiple comments in order", async () => {
    const comments = [
      { id: 1, user: { login: "alice" }, body: "First", created_at: "2026-01-01T00:00:00.000Z" },
      { id: 2, user: { login: "bob" }, body: "Second", created_at: "2026-01-02T00:00:00.000Z" },
      { id: 3, user: { login: "carol" }, body: "Third", created_at: "2026-01-03T00:00:00.000Z" },
    ];
    mockFetch(
      { body: rawIssue },
      { body: null, ok: false, status: 404 },
      { body: null, ok: false, status: 404 },
      { body: comments },
    );
    const ticket = await githubConnector.getTicket(conn, "acme/widgets/42");
    expect(ticket.comments).toEqual([
      { id: "1", author: "alice", body: "First", createdAt: "2026-01-01T00:00:00.000Z" },
      { id: "2", author: "bob", body: "Second", createdAt: "2026-01-02T00:00:00.000Z" },
      { id: "3", author: "carol", body: "Third", createdAt: "2026-01-03T00:00:00.000Z" },
    ]);
  });

  it("requests comments with per_page=100", async () => {
    const fetchFn = mockFetch(
      { body: rawIssue },
      { body: null, ok: false, status: 404 },
      { body: null, ok: false, status: 404 },
      { body: [] },
    );
    await githubConnector.getTicket(conn, "acme/widgets/42");
    const commentsCall = fetchFn.mock.calls.find(([url]) => String(url).includes("/comments"));
    expect(commentsCall?.[0]).toContain("per_page=100");
  });

  it("throws when the comments request fails", async () => {
    mockFetch(
      { body: rawIssue },
      { body: null, ok: false, status: 404 },
      { body: null, ok: false, status: 404 },
      { body: { message: "500" }, ok: false, status: 500 },
    );
    await expect(githubConnector.getTicket(conn, "acme/widgets/42")).rejects.toThrow();
  });
});

describe("githubConnector.testConnection", () => {
  it("resolves when /user returns ok", async () => {
    mockFetch({ body: { login: "alice" } });
    await expect(githubConnector.testConnection(conn)).resolves.toBeUndefined();
  });

  it("throws when /user is unauthorized", async () => {
    mockFetch({ body: { message: "Bad credentials" }, ok: false, status: 401 });
    await expect(githubConnector.testConnection(conn)).rejects.toThrow();
  });
});

describe("githubConnector.validateQuery", () => {
  it("returns the parsed query for a valid repo-scoped query", () => {
    expect(githubConnector.validateQuery({ owner: "acme", repo: "widgets" })).toMatchObject({ owner: "acme" });
  });

  it("throws for a query with neither repo nor org scope", () => {
    expect(() => githubConnector.validateQuery({})).toThrow();
  });
});

describe("githubConnector.listTickets (org mode)", () => {
  it("calls the search API with a qualifier string built from guided fields", async () => {
    const fetchFn = mockFetch({ body: { items: [{ ...rawIssue, repository_url: "https://api.github.com/repos/acme/widgets" }], total_count: 1 } });
    const result = await githubConnector.listTickets(conn, { org: "acme", state: "open", labels: ["bug"] });

    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].key).toBe("acme/widgets#42");
    const url = decodeURIComponent(fetchFn.mock.calls[0][0]);
    expect(url).toContain("/search/issues?q=");
    expect(url).toContain('is:issue org:"acme" is:open label:"bug"');
  });

  it("percent-encodes the composed search string in the raw request URL", async () => {
    const fetchFn = mockFetch({ body: { items: [], total_count: 0 } });
    await githubConnector.listTickets(conn, { org: "acme", labels: ['foo"bar'] });
    const rawUrl = fetchFn.mock.calls[0][0];
    expect(rawUrl).toContain("%22");
    expect(rawUrl).not.toContain('label:"foo');
  });

  it("uses the raw search string when provided instead of building one", async () => {
    const fetchFn = mockFetch({ body: { items: [], total_count: 0 } });
    await githubConnector.listTickets(conn, { org: "acme", search: "is:issue custom qualifier" });
    const url = decodeURIComponent(fetchFn.mock.calls[0][0]);
    expect(url).toContain("q=is:issue custom qualifier");
  });

  it("derives owner/repo from repository_url for each search result", async () => {
    mockFetch({ body: { items: [{ ...rawIssue, repository_url: "https://api.github.com/repos/other-org/other-repo" }], total_count: 1 } });
    const result = await githubConnector.listTickets(conn, { org: "acme" });
    expect(result.tickets[0].id).toBe("other-org/other-repo/42");
  });

  it("reports isLast: true once total_count is reached", async () => {
    mockFetch({ body: { items: [rawIssue], total_count: 1 } });
    const result = await githubConnector.listTickets(conn, { org: "acme" });
    expect(result.isLast).toBe(true);
    expect(result.nextPageToken).toBeUndefined();
  });

  it("returns a nextPageToken when more results remain", async () => {
    mockFetch({ body: { items: [rawIssue], total_count: 200 } });
    const result = await githubConnector.listTickets(conn, { org: "acme" }, "1");
    expect(result.isLast).toBe(false);
    expect(result.nextPageToken).toBe("2");
  });

  it("caps pagination at GitHub's 1000-result search limit", async () => {
    mockFetch({ body: { items: [rawIssue], total_count: 5000 } });
    const result = await githubConnector.listTickets(conn, { org: "acme" }, "20");
    expect(result.isLast).toBe(true);
  });

  it("filters out pull requests from the search results", async () => {
    mockFetch({
      body: {
        items: [
          { ...rawIssue, repository_url: "https://api.github.com/repos/acme/widgets" },
          { ...rawIssue, number: 43, pull_request: {}, repository_url: "https://api.github.com/repos/acme/widgets" },
        ],
        total_count: 2,
      },
    });
    const result = await githubConnector.listTickets(conn, { org: "acme" });
    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].key).toBe("acme/widgets#42");
  });

  it("accepts an org query with no additional filters (org itself is the scope)", () => {
    expect(() => githubConnector.validateQuery({ org: "acme" })).not.toThrow();
  });

  it("filters out a search result whose repository_url is missing or unparseable rather than producing a malformed id", async () => {
    mockFetch({
      body: {
        items: [
          { ...rawIssue, number: 1 }, // no repository_url
          { ...rawIssue, number: 2, repository_url: "https://api.github.com" }, // too few segments
          { ...rawIssue, number: 3, repository_url: "https://api.github.com/repos/acme/widgets" }, // valid
        ],
        total_count: 3,
      },
    });
    const result = await githubConnector.listTickets(conn, { org: "acme" });
    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].id).toBe("acme/widgets/3");
  });
});

describe("githubConnector.getTicket — parent/children success path", () => {
  it("populates parent and children when both endpoints return data", async () => {
    mockFetch(
      { body: rawIssue },
      { body: { ...rawIssue, number: 10, title: "Epic" } },
      { body: [{ ...rawIssue, number: 43, title: "Sub A" }, { ...rawIssue, number: 44, title: "Sub B" }] },
      { body: [] },
    );
    const ticket = await githubConnector.getTicket(conn, "acme/widgets/42");
    expect(ticket.parent).toEqual({ id: "10", key: "#10", title: "Epic" });
    expect(ticket.children).toEqual([
      { id: "43", key: "#43", title: "Sub A" },
      { id: "44", key: "#44", title: "Sub B" },
    ]);
  });
});
