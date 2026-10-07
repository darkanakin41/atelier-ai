import { describe, expect, it } from "vitest";
import { SETTINGS_SECTIONS, searchSettings } from "@/lib/settingsSearch";
import { SETTINGS_TABS } from "@/lib/settingsTabs";
import { shortcutsByScope } from "@/lib/shortcuts";

const ALL_GROUPS = shortcutsByScope();
const ids = (query: string) => searchSettings(query).sections.map((s) => s.id);
const shortcutIds = (query: string) => searchSettings(query).shortcutGroups.flatMap((g) => g.shortcuts.map((s) => s.id));

describe("searchSettings", () => {
  it("returns every section and shortcut for a blank query", () => {
    const result = searchSettings("   ");
    expect(result.sections).toEqual(SETTINGS_SECTIONS);
    expect(result.shortcutGroups).toEqual(ALL_GROUPS);
  });

  it("matches sections by field label, case-insensitively", () => {
    expect(ids("SCROLLBACK")).toEqual(["terminal"]);
  });

  it("needs every token to match somewhere in the section", () => {
    expect(ids("font theme")).toEqual(["appearance"]);
    expect(ids("font colour")).toEqual([]);
  });

  it("matches every section of a tab by the tab's label", () => {
    expect(searchSettings("general").sections).toEqual(SETTINGS_SECTIONS.filter((s) => s.tab === "general"));
  });

  it("includes the keyboard section, narrowed, when only shortcuts match", () => {
    expect(ids("fuzzy file")).toEqual(["keyboard"]);
    expect(shortcutIds("fuzzy file")).toEqual(["file-open"]);
    expect(searchSettings("fuzzy file").shortcutGroups.map((g) => g.scope)).toEqual(["global"]);
  });

  it("matches shortcuts on their key chords", () => {
    expect(shortcutIds("ctrl+,")).toContain("settings");
  });

  it("keeps a whole shortcut group when its title matches", () => {
    const copy = searchSettings("copy mode").shortcutGroups.find((g) => g.scope === "copy")!;
    expect(copy.shortcuts).toEqual(ALL_GROUPS.find((g) => g.scope === "copy")!.shortcuts);
  });

  it("keeps every shortcut when the keyboard section matches by itself", () => {
    expect(searchSettings("keyboard").shortcutGroups).toEqual(ALL_GROUPS);
  });

  it("returns nothing when no section or shortcut matches", () => {
    expect(searchSettings("zzzz-nothing")).toEqual({ sections: [], shortcutGroups: [] });
  });

  it("only indexes sections of tabs that exist", () => {
    const tabIds = SETTINGS_TABS.map((t) => t.id);
    for (const section of SETTINGS_SECTIONS) expect(tabIds).toContain(section.tab);
  });
});
