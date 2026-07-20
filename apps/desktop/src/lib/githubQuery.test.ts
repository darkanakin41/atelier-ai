import { describe, it, expect } from "vitest";
import { buildGitHubSearch } from "./githubQuery.js";

describe("buildGitHubSearch", () => {
  it("always includes is:issue", () => {
    expect(buildGitHubSearch({})).toBe("is:issue");
  });

  it("adds an org qualifier", () => {
    expect(buildGitHubSearch({ org: "acme" })).toBe('is:issue org:"acme"');
  });

  it("combines multiple qualifiers", () => {
    expect(buildGitHubSearch({ org: "acme", state: "open", labels: ["bug"] })).toBe(
      'is:issue org:"acme" is:open label:"bug"',
    );
  });
});
