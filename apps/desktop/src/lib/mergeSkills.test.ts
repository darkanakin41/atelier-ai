import { describe, it, expect } from "vitest";
import { mergeSkills, skillScope } from "./mergeSkills.js";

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

  it("marks a plugin-only skill as present in plugin, badged plugin, with its name and source", () => {
    const rows = mergeSkills([
      { name: "capture-note", scope: "plugin", description: "Save a note", hash: "h4", pluginName: "obsidian-tools", pluginMarketplace: "dark-tools" },
    ]);
    expect(rows).toEqual([
      {
        name: "capture-note",
        description: "Save a note",
        user: undefined,
        project: undefined,
        plugin: { present: true, hash: "h4", plugin: "obsidian-tools", source: "obsidian-tools (dark-tools)" },
        badge: "plugin",
      },
    ]);
  });

  it("badges a skill local when both a plugin and a local (user/project) copy exist", () => {
    const rows = mergeSkills([
      { name: "a", scope: "plugin", description: "Plugin copy", hash: "h5", pluginName: "foo", pluginMarketplace: "dark-tools" },
      { name: "a", scope: "user", description: "User copy", hash: "h1" },
    ]);
    expect(rows[0].badge).toBe("local");
    expect(rows[0].plugin).toEqual({ present: true, hash: "h5", plugin: "foo", source: "foo (dark-tools)" });
  });
});

describe("skillScope", () => {
  it("prefers project when present, even if a plugin copy also exists", () => {
    expect(
      skillScope({
        project: { present: true, hash: "h" },
        user: undefined,
        plugin: { present: true, hash: "h", plugin: "foo", source: "s" },
      }),
    ).toBe("project");
  });

  it("prefers user over plugin when project is absent", () => {
    expect(
      skillScope({
        project: undefined,
        user: { present: true, hash: "h" },
        plugin: { present: true, hash: "h", plugin: "foo", source: "s" },
      }),
    ).toBe("user");
  });

  it("falls back to plugin when neither project nor user is present", () => {
    expect(skillScope({ project: undefined, user: undefined, plugin: { present: true, hash: "h", plugin: "foo", source: "s" } })).toBe("plugin");
  });

  it("falls back to user when nothing is present", () => {
    expect(skillScope({ project: undefined, user: undefined, plugin: undefined })).toBe("user");
  });
});
