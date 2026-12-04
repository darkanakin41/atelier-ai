import type { LucideIcon } from "lucide-react";
import { SlidersHorizontal, Server, Bell, Keyboard, Info } from "lucide-react";

// Groups only label the Settings nav column — they don't change which tabs
// exist. Order here drives both the nav's group order and the order of the
// flat list, which keeps each group's tabs contiguous.
const GROUP_ORDER = [
  { id: "general", label: "General" },
  { id: "system", label: "System" },
  { id: "about", label: "About" },
] as const;

export type SettingsTabGroupId = (typeof GROUP_ORDER)[number]["id"];

export type SettingsTabDef = {
  id: string;
  label: string;
  icon: LucideIcon;
  group: SettingsTabGroupId;
};

export type SettingsTabGroup = {
  id: SettingsTabGroupId;
  label: string;
  tabs: SettingsTabDef[];
};

// Single source of truth for Settings' tabs — SettingsScreen's TabsList
// renders from this list, and the toolbar breadcrumb looks up a tab's label
// from it, so the two can't drift apart. Usage was promoted to a top-level
// view (mainView.kind === "usage") rather than a Settings tab — see #346.
// Machines merges what used to be two tabs (Machines + SSH Hosts) into one —
// see #382.
export const SETTINGS_TABS: SettingsTabDef[] = [
  { id: "general", label: "General", icon: SlidersHorizontal, group: "general" },
  { id: "keyboard", label: "Keyboard", icon: Keyboard, group: "general" },
  { id: "machines", label: "Machines", icon: Server, group: "system" },
  { id: "notifications", label: "Notifications", icon: Bell, group: "system" },
  { id: "about", label: "About", icon: Info, group: "about" },
];

export const SETTINGS_TAB_GROUPS: SettingsTabGroup[] = GROUP_ORDER.map(({ id, label }) => ({
  id,
  label,
  tabs: SETTINGS_TABS.filter((tab) => tab.group === id),
}));

export function settingsTabLabel(tabId: string): string {
  return SETTINGS_TABS.find((t) => t.id === tabId)?.label ?? tabId;
}
