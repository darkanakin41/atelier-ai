import { describe, expect, it } from "vitest";
import { SETTINGS_TABS, SETTINGS_TAB_GROUPS, settingsTabLabel } from "@/lib/settingsTabs";

describe("settingsTabLabel", () => {
  it("returns the label for a known tab id", () => {
    expect(settingsTabLabel("notifications")).toBe("Notifications");
  });

  it("falls back to the raw id for an unknown tab", () => {
    expect(settingsTabLabel("madeUpTab")).toBe("madeUpTab");
  });

  it("covers every defined tab", () => {
    for (const tab of SETTINGS_TABS) {
      expect(settingsTabLabel(tab.id)).toBe(tab.label);
    }
  });
});

describe("SETTINGS_TAB_GROUPS", () => {
  it("groups the flat tabs as General, System and About", () => {
    expect(SETTINGS_TAB_GROUPS.map((g) => g.label)).toEqual(["General", "System", "About"]);
    expect(SETTINGS_TAB_GROUPS.map((g) => g.tabs.map((t) => t.id))).toEqual([
      ["general", "keyboard"],
      ["machines", "notifications"],
      ["about"],
    ]);
  });

  it("derives its tabs from SETTINGS_TABS, each exactly once and in flat order", () => {
    expect(SETTINGS_TAB_GROUPS.flatMap((g) => g.tabs.map((t) => t.id))).toEqual(
      SETTINGS_TABS.map((t) => t.id),
    );
  });

  it("files every tab under the group it declares", () => {
    for (const tab of SETTINGS_TABS) {
      const group = SETTINGS_TAB_GROUPS.find((g) => g.id === tab.group);
      expect(group?.tabs).toContain(tab);
    }
  });
});
