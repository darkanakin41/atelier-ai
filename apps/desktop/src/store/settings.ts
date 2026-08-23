import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { setSentryEnabled } from "@/lib/telemetry";
import type { AgentId, LaunchOptions } from "@/lib/agents";
import type { NotificationSettings } from "@/lib/notifications";
import { DEFAULT_TERMINAL_THEME } from "@/lib/terminalThemes";

export type Settings = {
  defaultAgentId: AgentId;
  terminalFontSize: number;
  terminalTheme: string;
  notifications: NotificationSettings;
  defaultLaunchOptions?: LaunchOptions;
  // Overrides Edge auto-detection (#224 §4) — undefined means "let Rust's
  // detect_edge_path pick the default install location".
  previewBrowserPath?: string;
  // Opt-in Sentry error reporting (frontend: @/lib/telemetry.ts; backend:
  // read straight from this same settings.json in src-tauri's lib.rs).
  telemetryEnabled: boolean;
  // Version the user last viewed on Settings > About — drives the "new
  // version" dot on the header's Settings gear (#275).
  lastSeenVersion?: string;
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
  defaultLaunchOptions: undefined,
  previewBrowserPath: undefined,
  telemetryEnabled: false,
  lastSeenVersion: undefined,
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
    const saved = await getPersisted<Partial<Settings>>(store, KEY, {});
    set({
      ...DEFAULTS,
      ...saved,
      notifications: { ...DEFAULTS.notifications, ...(saved.notifications ?? {}) },
      loaded: true,
    });
    setSentryEnabled(get().telemetryEnabled);
  },

  update: async (patch) => {
    set(patch);
    const current = get();
    if ("telemetryEnabled" in patch) setSentryEnabled(current.telemetryEnabled);
    await setPersisted(store, KEY, {
      defaultAgentId: current.defaultAgentId,
      terminalFontSize: current.terminalFontSize,
      terminalTheme: current.terminalTheme,
      notifications: current.notifications,
      defaultLaunchOptions: current.defaultLaunchOptions,
      previewBrowserPath: current.previewBrowserPath,
      telemetryEnabled: current.telemetryEnabled,
      lastSeenVersion: current.lastSeenVersion,
    });
  },
}));
