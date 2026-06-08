import { describe, it, expect } from "vitest";
import { getConnector } from "./registry.js";
import { gitlabConnector } from "./gitlab.js";

describe("getConnector", () => {
  it("returns the GitLab connector for the gitlab provider", () => {
    expect(getConnector("gitlab")).toBe(gitlabConnector);
  });

  it("throws for an unknown provider", () => {
    expect(() => getConnector("jira")).toThrow();
  });
});
