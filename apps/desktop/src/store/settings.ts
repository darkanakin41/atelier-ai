import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { setSentryEnabled } from "@/lib/telemetry";
import { omitKey } from "@/lib/omitKey";
import type { AgentId, LaunchOptions } from "@/lib/agents";
import type { NotificationSettings } from "@/lib/notifications";
import type { MainView } from "@/lib/breadcrumbSegments";
import { DEFAULT_TERMINAL_THEME } from "@/lib/terminalThemes";
import { DEFAULT_TERMINAL_SCROLLBACK } from "@/lib/terminalPreferences";
import { PANEL_WIDTH_DEFAULT } from "@/lib/panelWidth";
import { SETTINGS_TABS } from "@/lib/settingsTabs";
import { DEFAULT_UI_SCALE, clampUiScale } from "@/lib/uiScale";

// App-shell layout state — window chrome the user arranges by hand
// (sidebar/panel sizing, collapse state, which screen is showing). Persisted
// so it survives a relaunch instead of resetting every time (#274).
// `panelCollapsedByWorkspace`/`panelActiveTabByWorkspace` are keyed per
// workspace id rather than global, so toggling the panel or switching its
// tab in one workspace doesn't leak into another.
export type LayoutSettings = {
  sidebarWidth: number;
  panelWidth: number;
  sidebarCollapsed: boolean;
  collapsedSidebarGroups: string[];
  mainView: MainView;
  panelCollapsedByWorkspace: Record<string, boolean>;
  panelActiveTabByWorkspace: Record<string, string>;
  // Which root of a multi-root workspace the panel is scoped to (#288) —
  // same per-workspace keying rationale as panelActiveTabByWorkspace.
  panelActiveRootByWorkspace: Record<string, string>;
  // Per-workspace collapse state of each Git panel section, keyed by section
  // id (#483) — same per-workspace keying rationale as panelActiveTabByWorkspace.
  gitPanelSectionsCollapsedByWorkspace: Record<string, Record<string, boolean>>;
  // Whether the file explorer's Recent group is collapsed — global rather
  // than per-workspace, since it's a "do I want to see this at all" toggle
  // rather than per-workspace state (#317).
  recentFilesCollapsed: boolean;
  // The last Settings tab the user viewed — used as the default the next
  // time Settings opens without an explicit tab requested (#369).
  lastSettingsTab: string;
};

const DEFAULT_LAYOUT: LayoutSettings = {
  sidebarWidth: 320,
  panelWidth: PANEL_WIDTH_DEFAULT,
  sidebarCollapsed: false,
  collapsedSidebarGroups: [],
  mainView: { kind: "workspace" },
  panelCollapsedByWorkspace: {},
  panelActiveTabByWorkspace: {},
  panelActiveRootByWorkspace: {},
  gitPanelSectionsCollapsedByWorkspace: {},
  recentFilesCollapsed: false,
  lastSettingsTab: SETTINGS_TABS[0].id,
};

export type Settings = {
  defaultAgentId: AgentId;
  terminalFontSize: number;
  // App-chrome scale, 85–150 (%). Sets the root font size; terminal font size
  // stays a separate setting.
  uiScale: number;
  terminalTheme: string;
  terminalScrollback: number;
  copyOnSelect: boolean;
  // The dark half of the "System" theme; the light half is always LIGHT_THEME.
  systemDarkTheme: string;
  // Forces xterm to maintain a live DOM mirror of the buffer for assistive
  // tech (#292). On by default for accessibility — screen-reader users get a
  // usable terminal without having to find the setting first — while the
  // Settings toggle lets anyone who'd rather trade it for render performance
  // on a busy multi-pane workspace turn it off.
  screenReaderMode: boolean;
  notifications: NotificationSettings;
  defaultLaunchOptions?: LaunchOptions;
  // Overrides Edge auto-detection (#224 §4) — undefined means "let Rust's
  // detect_edge_path pick the default install location".
  previewBrowserPath?: string;
  // Where the folder picker starts when a workspace is created on this machine.
  localWorkspaceRoot?: string;
  // Opt-in Sentry error reporting (frontend: @/lib/telemetry.ts; backend:
  // read straight from this same settings.json in src-tauri's lib.rs).
  telemetryEnabled: boolean;
  // Version the user last viewed on Settings > About or in the What's new
  // dialog — drives that dialog and the "new version" dot on the header's
  // Settings gear (#275).
  lastSeenVersion?: string;
  checkUpdates: boolean;
  // Whether the Usage view should lead with quota (Subscription — dollar
  // figures are fictional) or with USD (API credits, pay-as-you-go). See #357.
  billingPlan: BillingPlan;
  // Monthly USD budget shown as a meter on the Usage view. 0 disables it.
  usageBudgetUsd: number;
  onboardingTipsDismissed: boolean;
  // Offers chat sessions at launch. Turning it off leaves the open ones as they are.
  chatSessions: boolean;
  // Host key -> folders in which the user lets chats run. Claude Code keeps its own list.
  trustedChatFolders: Record<string, string[]>;
  // Shortcut id -> chord override (e.g. command-palette -> "Ctrl+Shift+K").
  shortcutOverrides: Record<string, string>;
  layout: LayoutSettings;
};

export type BillingPlan = "subscription" | "apiCredits";

const DEFAULTS: Settings = {
  defaultAgentId: "claude",
  terminalFontSize: 14,
  uiScale: DEFAULT_UI_SCALE,
  terminalTheme: DEFAULT_TERMINAL_THEME,
  terminalScrollback: DEFAULT_TERMINAL_SCROLLBACK,
  copyOnSelect: false,
  systemDarkTheme: DEFAULT_TERMINAL_THEME,
  screenReaderMode: true,
  notifications: {
    enabled: true,
    onBlocked: true,
    onDone: true,
    onExited: true,
    toast: true,
    system: true,
    systemOnlyWhenUnfocused: true,
    sound: false,
  },
  defaultLaunchOptions: undefined,
  previewBrowserPath: undefined,
  telemetryEnabled: false,
  lastSeenVersion: undefined,
  checkUpdates: true,
  billingPlan: "apiCredits",
  usageBudgetUsd: 0,
  onboardingTipsDismissed: false,
  chatSessions: false,
  trustedChatFolders: {},
  shortcutOverrides: {},
  layout: DEFAULT_LAYOUT,
};

const KEY = "settings";
const store = new LazyStore("settings.json");

// Sidebar/panel resize handles fire onResize on every pointer-move — writing
// to disk on each one would hammer the LazyStore. updateLayout's debounce
// option coalesces those into one write after the drag settles.
const LAYOUT_PERSIST_DEBOUNCE_MS = 300;
let layoutPersistTimer: ReturnType<typeof setTimeout> | undefined;

function serialize(s: Settings): Settings {
  return {
    defaultAgentId: s.defaultAgentId,
    terminalFontSize: s.terminalFontSize,
    uiScale: s.uiScale,
    terminalTheme: s.terminalTheme,
    terminalScrollback: s.terminalScrollback,
    copyOnSelect: s.copyOnSelect,
    systemDarkTheme: s.systemDarkTheme,
    screenReaderMode: s.screenReaderMode,
    notifications: s.notifications,
    defaultLaunchOptions: s.defaultLaunchOptions,
    previewBrowserPath: s.previewBrowserPath,
    localWorkspaceRoot: s.localWorkspaceRoot,
    telemetryEnabled: s.telemetryEnabled,
    lastSeenVersion: s.lastSeenVersion,
    checkUpdates: s.checkUpdates,
    billingPlan: s.billingPlan,
    usageBudgetUsd: s.usageBudgetUsd,
    onboardingTipsDismissed: s.onboardingTipsDismissed,
    chatSessions: s.chatSessions,
    trustedChatFolders: s.trustedChatFolders,
    shortcutOverrides: s.shortcutOverrides,
    layout: s.layout,
  };
}

// Shared by update()/updateLayout()/flushLayoutPersist(). A LazyStore write
// failure (disk full, file locked) is logged rather than thrown: the
// in-memory state is already correct, so the user only loses this one write,
// not the whole app.
async function persistNow(get: () => State): Promise<void> {
  try {
    await setPersisted(store, KEY, serialize(get()));
  } catch (e) {
    console.error("Failed to persist settings", e);
  }
}

type State = Settings & {
  loaded: boolean;
  load: () => Promise<void>;
  update: (patch: Partial<Settings>) => Promise<void>;
  // `opts.debounce` resolves as soon as the write is *scheduled*, not once it
  // lands on disk — it's fire-and-forget by design (see the comment above
  // LAYOUT_PERSIST_DEBOUNCE_MS). Never await a debounced call expecting the
  // write to be durable by the time it resolves; only the non-debounced path
  // (the default) actually waits for the disk write.
  updateLayout: (patch: Partial<LayoutSettings>, opts?: { debounce?: boolean }) => Promise<void>;
  clearWorkspaceLayout: (workspaceId: string) => Promise<void>;
  // Persists a pending debounced write immediately instead of waiting out
  // LAYOUT_PERSIST_DEBOUNCE_MS — called right before the app actually quits
  // (see useTrayLifecycle) so a resize-then-quit doesn't lose the write.
  flushLayoutPersist: () => Promise<void>;
};

export const useSettings = create<State>((set, get) => ({
  ...DEFAULTS,
  loaded: false,

  load: async () => {
    const saved = await getPersisted<Partial<Settings>>(store, KEY, {});
    set({
      ...DEFAULTS,
      ...saved,
      uiScale: clampUiScale(saved.uiScale ?? DEFAULTS.uiScale),
      notifications: { ...DEFAULTS.notifications, ...(saved.notifications ?? {}) },
      layout: { ...DEFAULT_LAYOUT, ...(saved.layout ?? {}) },
      loaded: true,
    });
    setSentryEnabled(get().telemetryEnabled);
  },

  update: async (patch) => {
    set(patch);
    const current = get();
    if ("telemetryEnabled" in patch) setSentryEnabled(current.telemetryEnabled);
    await persistNow(get);
  },

  updateLayout: async (patch, opts) => {
    set((s) => ({ layout: { ...s.layout, ...patch } }));
    // Guards against a write landing before load() has hydrated the rest of
    // Settings from disk — get() would still be DEFAULTS for every other
    // field at that point, and persisting it would clobber the user's real
    // defaultAgentId/notifications/etc. with defaults. The in-memory patch
    // above still applies either way; only the disk write is skipped.
    if (!get().loaded) return;
    if (!opts?.debounce) {
      if (layoutPersistTimer) {
        clearTimeout(layoutPersistTimer);
        layoutPersistTimer = undefined;
      }
      await persistNow(get);
      return;
    }
    if (layoutPersistTimer) clearTimeout(layoutPersistTimer);
    layoutPersistTimer = setTimeout(() => {
      layoutPersistTimer = undefined;
      if (get().loaded) void persistNow(get);
    }, LAYOUT_PERSIST_DEBOUNCE_MS);
  },

  clearWorkspaceLayout: async (workspaceId) => {
    const s = get();
    if (
      !(workspaceId in s.layout.panelCollapsedByWorkspace) &&
      !(workspaceId in s.layout.panelActiveTabByWorkspace) &&
      !(workspaceId in s.layout.panelActiveRootByWorkspace) &&
      !(workspaceId in s.layout.gitPanelSectionsCollapsedByWorkspace)
    ) {
      return;
    }
    await get().updateLayout({
      panelCollapsedByWorkspace: omitKey(s.layout.panelCollapsedByWorkspace, workspaceId),
      panelActiveTabByWorkspace: omitKey(s.layout.panelActiveTabByWorkspace, workspaceId),
      panelActiveRootByWorkspace: omitKey(s.layout.panelActiveRootByWorkspace, workspaceId),
      gitPanelSectionsCollapsedByWorkspace: omitKey(s.layout.gitPanelSectionsCollapsedByWorkspace, workspaceId),
    });
  },

  flushLayoutPersist: async () => {
    if (!layoutPersistTimer) return;
    clearTimeout(layoutPersistTimer);
    layoutPersistTimer = undefined;
    await persistNow(get);
  },
}));
