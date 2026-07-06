import { describe, it, expect } from "vitest";
import { buildJql, JiraQuerySchema } from "./jiraQuery.js";

describe("JiraQuerySchema", () => {
  it("accepts a fully populated payload", () => {
    expect(() =>
      JiraQuerySchema.parse({
        project: "FOO",
        status: "In Progress",
        assignee: "jsmith",
        sprint: "Sprint 3",
        labels: ["bug", "frontend"],
        ticketKey: "FOO-5",
        jql: "project = FOO",
      }),
    ).not.toThrow();
  });

  it("accepts an empty object (all fields optional)", () => {
    expect(() => JiraQuerySchema.parse({})).not.toThrow();
  });

  it("rejects a non-array labels field", () => {
    expect(() => JiraQuerySchema.parse({ labels: "bug" })).toThrow();
  });
});

describe("buildJql", () => {
  it("returns empty string for empty query", () => {
    expect(buildJql({})).toBe("");
  });
  it("builds project clause", () => {
    expect(buildJql({ project: "FOO" })).toBe('project = "FOO"');
  });
  it("builds status clause", () => {
    expect(buildJql({ status: "In Progress" })).toBe('status = "In Progress"');
  });
  it("builds assignee clause", () => {
    expect(buildJql({ assignee: "jsmith" })).toBe('assignee = "jsmith"');
  });
  it("builds sprint clause", () => {
    expect(buildJql({ sprint: "Sprint 3" })).toBe('sprint = "Sprint 3"');
  });
  it("builds labels clause", () => {
    expect(buildJql({ labels: ["bug", "frontend"] })).toBe('labels in ("bug", "frontend")');
  });
  it("skips empty labels array", () => {
    expect(buildJql({ labels: [] })).toBe("");
  });
  it("combines multiple fields with AND", () => {
    const jql = buildJql({ project: "FOO", status: "In Progress", labels: ["bug"] });
    expect(jql).toBe('project = "FOO" AND status = "In Progress" AND labels in ("bug")');
  });
  it("escapes double quotes in values", () => {
    expect(buildJql({ project: 'FOO"BAR' })).toBe('project = "FOO\\"BAR"');
  });
  it("escapes backslashes in values", () => {
    expect(buildJql({ project: "C:\\path" })).toBe('project = "C:\\\\path"');
  });
  it("builds issueKey clause for ticketKey", () => {
    expect(buildJql({ ticketKey: "TRS-1234" })).toBe('issueKey = "TRS-1234"');
  });
  it("combines ticketKey with project using AND", () => {
    expect(buildJql({ project: "FOO", ticketKey: "FOO-5" })).toBe(
      'project = "FOO" AND issueKey = "FOO-5"',
    );
  });
});
