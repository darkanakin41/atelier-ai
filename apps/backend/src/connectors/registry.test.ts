import { describe, it, expect } from "vitest";
import { getConnector } from "./registry.js";
import { gitlabConnector } from "./gitlab.js";
import { jiraConnector } from "./jira.js";
import { githubConnector } from "./github.js";

describe("getConnector", () => {
  it("returns the GitLab connector for the gitlab provider", () => {
    expect(getConnector("gitlab")).toBe(gitlabConnector);
  });

  it("returns jira connector for jira", () => {
    expect(getConnector("jira")).toBe(jiraConnector);
  });

  it("returns github connector for github", () => {
    expect(getConnector("github")).toBe(githubConnector);
  });

  it("throws for an unknown provider", () => {
    expect(() => getConnector("unknown")).toThrow();
  });
});
