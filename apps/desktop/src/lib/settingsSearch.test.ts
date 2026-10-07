import { describe, expect, it } from "vitest";
import { SETTINGS_SECTIONS, SHORTCUT_GROUPS, filterShortcutGroups, matchesQuery, searchSettings } from "@/lib/settingsSearch";
import { SETTINGS_TABS } from "@/lib/settingsTabs";

describe("matchesQuery", () => {
  it("matches everything for a blank query", () => {
    expect(matchesQuery(["Theme"], "   ")).toBe(true);
  });

  it("is case-insensitive and needs every token somewhere in the haystack", () => {
    expect(matchesQuery(["Terminal font size", "Theme"], "FONT theme")).toBe(true);
    expect(matchesQuery(["Terminal font size"], "font colour")).toBe(false);
  });
});

describe("filterShortcutGroups", () => {
  it("keeps only matching shortcuts and drops emptied groups", () => {
    const groups = filterShortcutGroups(SHORTCUT_GROUPS, "command palette");
    expect(groups.map((g) => g.scope)).toEqual(["global"]);
    expect(groups[0].shortcuts.map((s) => s.id)).toEqual(["command-palette"]);
  });

  it("matches on key chords", () => {
    const ids = filterShortcutGroups(SHORTCUT_GROUPS, "ctrl+,").flatMap((g) => g.shortcuts.map((s) => s.id));
    expect(ids).toContain("settings");
  });

  it("keeps a whole group when its title matches", () => {
    const group = filterShortcutGroups(SHORTCUT_GROUPS, "copy mode").find((g) => g.scope === "copy")!;
    expect(group.shortcuts).toEqual(SHORTCUT_GROUPS.find((g) => g.scope === "copy")!.shortcuts);
  });
});

describe("searchSettings", () => {
  it("returns every section and shortcut for a blank query", () => {
    expect(searchSettings("")).toEqual({ sections: SETTINGS_SECTIONS, shortcutGroups: SHORTCUT_GROUPS });
  });

  it("matches sections by field label", () => {
    expect(searchSettings("scrollback").sections.map((s) => s.id)).toEqual(["terminal"]);
  });

  it("matches every section of a tab by the tab's label", () => {
    const general = SETTINGS_SECTIONS.filter((s) => s.tab === "general");
    expect(searchSettings("general").sections).toEqual(general);
  });

  it("includes the keyboard section, narrowed, when only shortcuts match", () => {
    const result = searchSettings("fuzzy file");
    expect(result.sections.map((s) => s.id)).toEqual(["keyboard"]);
    expect(result.shortcutGroups.flatMap((g) => g.shortcuts.map((s) => s.id))).toEqual(["file-open"]);
  });

  it("keeps every shortcut when the keyboard section matches by itself", () => {
    expect(searchSettings("keyboard").shortcutGroups).toBe(SHORTCUT_GROUPS);
  });

  it("returns nothing when no section or shortcut matches", () => {
    expect(searchSettings("zzzz-nothing")).toEqual({ sections: [], shortcutGroups: [] });
  });

  it("only indexes sections of tabs that exist", () => {
    const tabIds = SETTINGS_TABS.map((t) => t.id);
    for (const section of SETTINGS_SECTIONS) expect(tabIds).toContain(section.tab);
  });
});
