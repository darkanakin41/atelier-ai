import type { LucideIcon } from "lucide-react";
import { SlidersHorizontal, Server, Bell, Keyboard, Info } from "lucide-react";

export type SettingsTabDef = { id: string; label: string; icon: LucideIcon };

// Single source of truth for Settings' tabs — SettingsScreen's TabsList
// renders from this list, and the toolbar breadcrumb looks up a tab's label
// from it, so the two can't drift apart. Usage was promoted to a top-level
// view (mainView.kind === "usage") rather than a Settings tab — see #346.
// Machines merges what used to be two tabs (Machines + SSH Hosts) into one —
// see #382.
export const SETTINGS_TABS: SettingsTabDef[] = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "machines", label: "Machines", icon: Server },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "keyboard", label: "Keyboard", icon: Keyboard },
  { id: "about", label: "About", icon: Info },
];

export function settingsTabLabel(tabId: string): string {
  return SETTINGS_TABS.find((t) => t.id === tabId)?.label ?? tabId;
}
