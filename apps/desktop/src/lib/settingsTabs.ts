import type { LucideIcon } from "lucide-react";
import { SlidersHorizontal, Server, KeyRound, Bell, Info } from "lucide-react";

export type SettingsTabDef = { id: string; label: string; icon: LucideIcon };

// Single source of truth for Settings' tabs — SettingsScreen's TabsList
// renders from this list, and the toolbar breadcrumb looks up a tab's label
// from it, so the two can't drift apart. Usage was promoted to a top-level
// view (mainView.kind === "usage") rather than a Settings tab — see #346.
export const SETTINGS_TABS: SettingsTabDef[] = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "machines", label: "Machines", icon: Server },
  { id: "sshHosts", label: "SSH Hosts", icon: KeyRound },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "about", label: "About", icon: Info },
];

export function settingsTabLabel(tabId: string): string {
  return SETTINGS_TABS.find((t) => t.id === tabId)?.label ?? tabId;
}
