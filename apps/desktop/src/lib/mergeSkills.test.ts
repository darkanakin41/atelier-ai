import { describe, it, expect } from "vitest";
import { mergeSkills } from "./mergeSkills.js";

const local = [
  { name: "a", scope: "user" as const, description: "A", hash: "h1" },
];

describe("mergeSkills", () => {
  it("marks a user-only skill as present in user, absent in project", () => {
    const rows = mergeSkills(local);
    expect(rows).toEqual([
      { name: "a", description: "A", user: { present: true, hash: "h1" }, project: undefined, badge: "local" },
    ]);
  });
  it("marks a project-only skill as present in project, absent in user", () => {
    const rows = mergeSkills([{ name: "a", scope: "project", description: "A", hash: "h2" }]);
    expect(rows).toEqual([
      { name: "a", description: "A", user: undefined, project: { present: true, hash: "h2" }, badge: "local" },
    ]);
  });
  it("aggregates user and project entries for the same name into one row", () => {
    const rows = mergeSkills([
      { name: "a", scope: "project", description: "A project", hash: "h2" },
      { name: "a", scope: "user", description: "A user", hash: "h1" },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].user).toEqual({ present: true, hash: "h1" });
    expect(rows[0].project).toEqual({ present: true, hash: "h2" });
  });
  it("prefers the project description when both scopes are present", () => {
    const rows = mergeSkills([
      { name: "a", scope: "project", description: "A project", hash: "h2" },
      { name: "a", scope: "user", description: "A user", hash: "h1" },
    ]);
    expect(rows[0].description).toBe("A project");
  });
  it("falls back to the user description when project has none", () => {
    const rows = mergeSkills([{ name: "a", scope: "user", description: "A user", hash: "h1" }]);
    expect(rows[0].description).toBe("A user");
  });
  it("sorts rows by name", () => {
    const rows = mergeSkills([
      { name: "b", scope: "user", description: "", hash: "h" },
      { name: "a", scope: "user", description: "", hash: "h" },
    ]);
    expect(rows.map((r) => r.name)).toEqual(["a", "b"]);
  });
});
