import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import type { AgentId, LaunchOptions } from "@/lib/agents";
import type { NotificationSettings } from "@/lib/notifications";
import { DEFAULT_TERMINAL_THEME } from "@/lib/terminalThemes";
import { useBackend } from "./backend";

export type Settings = {
  defaultAgentId: AgentId;
  terminalFontSize: number;
  terminalTheme: string;
  notifications: NotificationSettings;
  deterministicStatus: boolean;
  statusHooks: { local: boolean; hosts: string[] };
  defaultLaunchOptions?: LaunchOptions;
};

const DEFAULTS: Settings = {
  defaultAgentId: "claude",
  terminalFontSize: 14,
  terminalTheme: DEFAULT_TERMINAL_THEME,
  notifications: {
    enabled: true,
    onBlocked: true,
    onDone: true,
    toast: true,
    system: true,
    systemOnlyWhenUnfocused: true,
    sound: false,
  },
  deterministicStatus: false,
  statusHooks: { local: false, hosts: [] },
  defaultLaunchOptions: undefined,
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
    set({
      ...DEFAULTS,
      ...saved,
      notifications: { ...DEFAULTS.notifications, ...(saved.notifications ?? {}) },
      statusHooks: { ...DEFAULTS.statusHooks, ...(saved.statusHooks ?? {}) },
      loaded: true,
    });

    const { client } = useBackend.getState();
    try {
      const prefs = await client.getPreferences();
      const patch: Partial<Settings> = {};
      if (typeof prefs["workspace.default_agent"] === "string") {
        patch.defaultAgentId = prefs["workspace.default_agent"] as AgentId;
      }
      if (Object.keys(patch).length) set(patch);
    } catch {
      // backend unavailable — keep local values
    }
  },

  update: async (patch) => {
    set(patch);
    const current = get();
    await store.set(KEY, {
      defaultAgentId: current.defaultAgentId,
      terminalFontSize: current.terminalFontSize,
      terminalTheme: current.terminalTheme,
      notifications: current.notifications,
      deterministicStatus: current.deterministicStatus,
      statusHooks: current.statusHooks,
      defaultLaunchOptions: current.defaultLaunchOptions,
    });
    await store.save();

    if (patch.defaultAgentId !== undefined) {
      const { client } = useBackend.getState();
      try {
        await client.setPreference("workspace.default_agent", patch.defaultAgentId);
      } catch {
        // best-effort
      }
    }
  },
}));
