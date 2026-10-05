import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { AGENTS, agentBinaryName, type AgentId } from "@/lib/agents";

type State = {
  availability: Partial<Record<AgentId, boolean>>;
  checked: boolean;
  checkAvailability: () => Promise<void>;
  recheck: () => Promise<void>;
};

// Shared by every agent picker so the "unavailable" label/title/disabled
// treatment can't drift between call sites (Dashboard, ProjectScreen,
// SettingsScreen, WorkspaceContextMenu).
export function agentAvailabilityDisplay(
  label: string,
  available: boolean,
): { label: string; disabled: boolean; title?: string } {
  if (available) return { label, disabled: false };
  return { label: `${label} (not installed)`, disabled: true, title: `${label} not installed` };
}

export function isAgentAvailable(
  availability: Partial<Record<AgentId, boolean>>,
  id: AgentId,
): boolean {
  return availability[id] !== false;
}

export function availableAgentIds(availability: Partial<Record<AgentId, boolean>>): AgentId[] {
  return (Object.keys(AGENTS) as AgentId[]).filter((id) => isAgentAvailable(availability, id));
}

export const useAgentAvailability = create<State>((set, get) => ({
  availability: {},
  checked: false,

  checkAvailability: async () => {
    if (get().checked) return;
    const ids = Object.keys(AGENTS) as AgentId[];
    const results = await Promise.all(
      ids.map(async (id) => {
        try {
          return await invoke<boolean>("check_agent_binary", { name: agentBinaryName(id) });
        } catch {
          return false;
        }
      }),
    );
    const availability: Partial<Record<AgentId, boolean>> = {};
    ids.forEach((id, i) => { availability[id] = !!results[i]; });
    set({ availability, checked: true });
  },

  // checkAvailability short-circuits once `checked` is true (the app-bootstrap
  // fast path), so a user who installs an agent after that has no way back in
  // — this clears the flag so the next checkAvailability() actually re-probes.
  recheck: async () => {
    set({ checked: false });
    await get().checkAvailability();
  },
}));
