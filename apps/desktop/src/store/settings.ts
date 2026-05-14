import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import type { AgentId } from "@/lib/agents";

export type Settings = {
  defaultAgentId: AgentId;
  terminalFontSize: number;
};

const DEFAULTS: Settings = {
  defaultAgentId: "claude",
  terminalFontSize: 14,
};

const KEY = "settings";
const store = new LazyStore("settings.json");

type State = Settings & {
  loaded: boolean;
  load: () => Promise<void>;
  update: (patch: Partial<Settings>) => Promise<void>;
};

export const useSettings = create<State>((set, get) => ({
  ...DEFAULTS,
  loaded: false,

  load: async () => {
    const saved = (await store.get<Partial<Settings>>(KEY)) ?? {};
    set({ ...DEFAULTS, ...saved, loaded: true });
  },

  update: async (patch) => {
    set(patch);
    const current = get();
    await store.set(KEY, {
      defaultAgentId: current.defaultAgentId,
      terminalFontSize: current.terminalFontSize,
    });
    await store.save();
  },
}));
