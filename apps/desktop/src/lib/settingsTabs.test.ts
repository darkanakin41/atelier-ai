import { describe, expect, it } from "vitest";
import { SETTINGS_TABS, settingsTabLabel } from "@/lib/settingsTabs";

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
