import { shortcutsByScope, type ShortcutGroup } from "@/lib/shortcuts";
import { settingsTabLabel } from "@/lib/settingsTabs";

export type SettingsSectionId =
  | "appearance"
  | "terminal"
  | "workspace-defaults"
  | "browser"
  | "launch-options"
  | "usage"
  | "privacy"
  | "machines"
  | "notifications"
  | "keyboard"
  | "about";

export type SettingsSection = { id: SettingsSectionId; tab: string; keywords: readonly string[] };

// Search index for Settings' search box, in render order. Keywords should
// cover every visible field label in the section so typing one finds it.
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: "appearance", tab: "general", keywords: ["Appearance", "Terminal font size", "UI scale", "Theme", "Dark theme", "Terminal screen-reader output", "accessibility"] },
  { id: "terminal", tab: "general", keywords: ["Terminal", "Scrollback", "history", "Copy on select", "clipboard"] },
  { id: "workspace-defaults", tab: "general", keywords: ["Workspace defaults", "Agent for new workspaces"] },
  { id: "browser", tab: "general", keywords: ["Browser", "Browser executable", "preview", "path"] },
  { id: "launch-options", tab: "general", keywords: ["Launch options", "Model", "Plan mode", "Extra arguments", "sessions"] },
  { id: "usage", tab: "general", keywords: ["Usage", "Billing", "Subscription", "API credits", "cost", "quota"] },
  { id: "privacy", tab: "general", keywords: ["Privacy", "Send crash & error reports to Sentry", "telemetry"] },
  { id: "machines", tab: "machines", keywords: ["Machines", "Add host", "Import from SSH config", "accounts", "SSH hosts", "remote", "login"] },
  { id: "notifications", tab: "notifications", keywords: ["Notifications", "Enable notifications", "Agent is blocked", "Agent finishes a task", "In-app toast", "System notification", "Only when window unfocused", "Play sound"] },
  { id: "keyboard", tab: "keyboard", keywords: ["Keyboard shortcuts", "keybindings", "hotkeys"] },
  { id: "about", tab: "about", keywords: ["About", "Current version", "changelog", "what's new", "Diagnostics", "logs", "Updates", "Check for updates"] },
];

const SHORTCUT_GROUPS = shortcutsByScope();

function matchesQuery(haystack: readonly string[], query: string): boolean {
  const text = haystack.join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((token) => text.includes(token));
}

function filterShortcutGroups(groups: ShortcutGroup[], query: string): ShortcutGroup[] {
  return groups
    .map((group) => ({
      ...group,
      shortcuts: group.shortcuts.filter((s) => matchesQuery([group.title, s.label, ...s.keys], query)),
    }))
    .filter((group) => group.shortcuts.length > 0);
}

// The Keyboard section also matches on any shortcut's label or keys, and
// then lists only the matching shortcuts — unless the section itself matched
// (e.g. "keyboard"), in which case every shortcut stays listed.
export function searchSettings(query: string): { sections: SettingsSection[]; shortcutGroups: ShortcutGroup[] } {
  const matchesItself = (section: SettingsSection) =>
    matchesQuery([settingsTabLabel(section.tab), ...section.keywords], query);
  const matchingShortcuts = filterShortcutGroups(SHORTCUT_GROUPS, query);
  const sections = SETTINGS_SECTIONS.filter(
    (section) => matchesItself(section) || (section.id === "keyboard" && matchingShortcuts.length > 0),
  );
  const keyboardMatchedItself = sections.some((section) => section.id === "keyboard" && matchesItself(section));
  return { sections, shortcutGroups: keyboardMatchedItself ? SHORTCUT_GROUPS : matchingShortcuts };
}
