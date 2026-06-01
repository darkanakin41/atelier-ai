import { describe, it, expect } from "vitest";
import { mergeSkills } from "./mergeSkills.js";

const server = [{ name: "a", description: "A", contentHash: "h1" }];
const local = [
  { name: "a", scope: "user" as const, description: "A", hash: "h1" },
];

describe("mergeSkills", () => {
  it("marks a server-only skill as available", () => {
    const rows = mergeSkills([{ name: "x", description: "X", contentHash: "hX" }], []);
    expect(rows).toEqual([
      expect.objectContaining({ name: "x", badge: "available", server: { present: true, hash: "hX" } }),
    ]);
  });
  it("marks a matching server+local skill as installed", () => {
    const rows = mergeSkills(server, local);
    expect(rows[0].badge).toBe("installed");
    expect(rows[0].user).toEqual({ present: true, hash: "h1" });
  });
  it("marks a differing server+local skill as update", () => {
    const rows = mergeSkills(server, [{ ...local[0], hash: "h2" }]);
    expect(rows[0].badge).toBe("update");
  });
  it("marks a local-only skill as local", () => {
    const rows = mergeSkills([], local);
    expect(rows[0].badge).toBe("local");
    expect(rows[0].server).toBeUndefined();
  });
  it("project presence takes badge precedence over user for the summary", () => {
    const rows = mergeSkills(server, [
      { name: "a", scope: "project", description: "A", hash: "h2" },
      { name: "a", scope: "user", description: "A", hash: "h1" },
    ]);
    expect(rows[0].badge).toBe("update");
    expect(rows[0].user).toEqual({ present: true, hash: "h1" });
    expect(rows[0].project).toEqual({ present: true, hash: "h2" });
  });
  it("sorts rows by name", () => {
    const rows = mergeSkills(
      [{ name: "b", description: "", contentHash: "h" }, { name: "a", description: "", contentHash: "h" }],
      [],
    );
    expect(rows.map((r) => r.name)).toEqual(["a", "b"]);
  });
});
