import type { LucideIcon } from "lucide-react";
import { SlidersHorizontal, Server, KeyRound, Activity, Bell, Info } from "lucide-react";

export type SettingsTabDef = { id: string; label: string; icon: LucideIcon };

// Single source of truth for Settings' tabs — SettingsScreen's TabsList
// renders from this list, and the toolbar breadcrumb looks up a tab's label
// from it, so the two can't drift apart.
export const SETTINGS_TABS: SettingsTabDef[] = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "machines", label: "Machines", icon: Server },
  { id: "sshHosts", label: "SSH Hosts", icon: KeyRound },
  { id: "usage", label: "Usage", icon: Activity },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "about", label: "About", icon: Info },
];

export function settingsTabLabel(tabId: string): string {
  return SETTINGS_TABS.find((t) => t.id === tabId)?.label ?? tabId;
}
