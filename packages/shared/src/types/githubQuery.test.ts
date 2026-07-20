import { describe, it, expect } from "vitest";
import { GitHubQuerySchema, buildGitHubSearch } from "./githubQuery.js";

describe("GitHubQuerySchema", () => {
  it("accepts a repo-scoped query", () => {
    expect(GitHubQuerySchema.safeParse({ owner: "acme", repo: "widgets", state: "open" }).success).toBe(true);
  });

  it("accepts an org-scoped query", () => {
    expect(GitHubQuerySchema.safeParse({ org: "acme", labels: ["bug"] }).success).toBe(true);
  });

  it("rejects a query with neither owner+repo nor org", () => {
    expect(GitHubQuerySchema.safeParse({ state: "open" }).success).toBe(false);
  });

  it("rejects a query with both owner+repo and org", () => {
    expect(GitHubQuerySchema.safeParse({ owner: "acme", repo: "widgets", org: "acme" }).success).toBe(false);
  });

  it("rejects a repo-scoped query missing repo", () => {
    expect(GitHubQuerySchema.safeParse({ owner: "acme" }).success).toBe(false);
  });

  it("rejects an unknown state", () => {
    expect(GitHubQuerySchema.safeParse({ owner: "acme", repo: "widgets", state: "pending" }).success).toBe(false);
  });

  it("accepts a raw search string", () => {
    expect(GitHubQuerySchema.safeParse({ org: "acme", search: "is:issue is:open" }).success).toBe(true);
  });

  it("accepts a ticketNumber filter", () => {
    expect(
      GitHubQuerySchema.safeParse({ owner: "acme", repo: "widgets", ticketNumber: "42" }).success,
    ).toBe(true);
  });
});

describe("buildGitHubSearch", () => {
  it("always includes is:issue", () => {
    expect(buildGitHubSearch({})).toBe("is:issue");
  });

  it("adds an org qualifier", () => {
    expect(buildGitHubSearch({ org: "acme" })).toBe('is:issue org:"acme"');
  });

  it("adds an is:open qualifier for state open", () => {
    expect(buildGitHubSearch({ state: "open" })).toBe("is:issue is:open");
  });

  it("adds an is:closed qualifier for state closed", () => {
    expect(buildGitHubSearch({ state: "closed" })).toBe("is:issue is:closed");
  });

  it("omits a state qualifier for state all", () => {
    expect(buildGitHubSearch({ state: "all" })).toBe("is:issue");
  });

  it("adds one label qualifier per label", () => {
    expect(buildGitHubSearch({ labels: ["bug", "p1"] })).toBe('is:issue label:"bug" label:"p1"');
  });

  it("adds a milestone qualifier", () => {
    expect(buildGitHubSearch({ milestone: "v2" })).toBe('is:issue milestone:"v2"');
  });

  it("escapes double quotes in label values", () => {
    expect(buildGitHubSearch({ labels: ['foo"bar'] })).toBe('is:issue label:"foo\\"bar"');
  });

  it("escapes double quotes in milestone values", () => {
    expect(buildGitHubSearch({ milestone: 'v"2' })).toBe('is:issue milestone:"v\\"2"');
  });

  it("adds an assignee qualifier", () => {
    expect(buildGitHubSearch({ assignee: "octocat" })).toBe('is:issue assignee:"octocat"');
  });

  it("escapes double quotes in org values", () => {
    expect(buildGitHubSearch({ org: 'ac"me' })).toBe('is:issue org:"ac\\"me"');
  });

  it("escapes double quotes in assignee values", () => {
    expect(buildGitHubSearch({ assignee: 'oct"cat' })).toBe('is:issue assignee:"oct\\"cat"');
  });

  it("escapes backslashes before quotes (backslash-then-quote order)", () => {
    expect(buildGitHubSearch({ labels: ["foo\\"] })).toBe('is:issue label:"foo\\\\"');
    expect(buildGitHubSearch({ milestone: "v\\" })).toBe('is:issue milestone:"v\\\\"');
    expect(buildGitHubSearch({ org: "ac\\me" })).toBe('is:issue org:"ac\\\\me"');
    expect(buildGitHubSearch({ assignee: "oct\\cat" })).toBe('is:issue assignee:"oct\\\\cat"');
  });

  it("appends ticketNumber as a quoted free-text term", () => {
    expect(buildGitHubSearch({ ticketNumber: "42" })).toBe('is:issue "42"');
  });

  it("escapes ticketNumber values", () => {
    expect(buildGitHubSearch({ ticketNumber: 'foo"bar' })).toBe('is:issue "foo\\"bar"');
  });

  it("escapes a combined backslash and quote in escape order (backslash first, then quote)", () => {
    expect(buildGitHubSearch({ ticketNumber: 'foo\\"bar' })).toBe('is:issue "foo\\\\\\"bar"');
    expect(buildGitHubSearch({ labels: ['foo\\"bar'] })).toBe('is:issue label:"foo\\\\\\"bar"');
  });

  it("combines multiple qualifiers in a stable order", () => {
    expect(
      buildGitHubSearch({ org: "acme", state: "open", labels: ["bug"], milestone: "v2", assignee: "octocat" }),
    ).toBe('is:issue org:"acme" is:open label:"bug" milestone:"v2" assignee:"octocat"');
  });
});
