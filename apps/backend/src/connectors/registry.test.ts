import { describe, it, expect } from "vitest";
import { getConnector } from "./registry.js";
import { gitlabConnector } from "./gitlab.js";
import { jiraConnector } from "./jira.js";

describe("getConnector", () => {
  it("returns the GitLab connector for the gitlab provider", () => {
    expect(getConnector("gitlab")).toBe(gitlabConnector);
  });

  it("returns jira connector for jira", () => {
    expect(getConnector("jira")).toBe(jiraConnector);
  });

  it("throws for an unknown provider", () => {
    expect(() => getConnector("unknown")).toThrow();
  });
});
