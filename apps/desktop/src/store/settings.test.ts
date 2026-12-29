import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockGet, mockSet, mockSave, mockSetSentryEnabled } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockSave: vi.fn(),
  mockSetSentryEnabled: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = mockGet;
    set = mockSet;
    save = mockSave;
  },
}));

vi.mock("@/lib/telemetry", () => ({
  setSentryEnabled: mockSetSentryEnabled,
}));

const { useSettings } = await import("./settings");

const DEFAULT_NOTIFICATIONS = {
  enabled: true,
  onBlocked: true,
  onDone: true,
  onExited: true,
  toast: true,
  system: true,
  systemOnlyWhenUnfocused: true,
  sound: false,
};

const DEFAULT_LAYOUT = {
  sidebarWidth: 320,
  panelWidth: 430,
  sidebarCollapsed: false,
  collapsedSidebarGroups: [] as string[],
  mainView: { kind: "workspace" as const },
  panelCollapsedByWorkspace: {} as Record<string, boolean>,
  panelActiveTabByWorkspace: {} as Record<string, string>,
  panelActiveRootByWorkspace: {} as Record<string, string>,
  gitPanelSectionsCollapsedByWorkspace: {} as Record<string, Record<string, boolean>>,
  recentFilesCollapsed: false,
  lastSettingsTab: "general",
};

beforeEach(() => {
  useSettings.setState({
    defaultAgentId: "claude" as const,
    terminalFontSize: 14,
    uiScale: 100,
    terminalScrollback: 10_000,
    copyOnSelect: false,
    screenReaderMode: true,
    notifications: DEFAULT_NOTIFICATIONS,
    defaultLaunchOptions: { model: "sonnet", planMode: false },
    telemetryEnabled: false,
    checkUpdates: true,
    billingPlan: "apiCredits" as const,
    usageBudgetUsd: 0,
    onboardingTipsDismissed: false,
    chatSessions: false,
    trustedChatFolders: {},
    layout: DEFAULT_LAYOUT,
    loaded: false,
  });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
  mockSetSentryEnabled.mockReset();
});

describe("useSettings.load", () => {
  it("applies defaults when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useSettings.getState().load();
    const state = useSettings.getState();
    expect(state.defaultAgentId).toBe("claude");
    expect(state.terminalFontSize).toBe(14);
    expect(state.terminalTheme).toBe("atelier-dark");
    expect(state.screenReaderMode).toBe(true);
    expect(state.terminalScrollback).toBe(10_000);
    expect(state.copyOnSelect).toBe(false);
    expect(state.loaded).toBe(true);
  });

  it("restores persisted terminalScrollback and copyOnSelect", async () => {
    mockGet.mockResolvedValue({ terminalScrollback: 50_000, copyOnSelect: true });
    await useSettings.getState().load();
    expect(useSettings.getState().terminalScrollback).toBe(50_000);
    expect(useSettings.getState().copyOnSelect).toBe(true);
  });

  it("restores a persisted uiScale and clamps a corrupt one", async () => {
    mockGet.mockResolvedValue({ uiScale: 125 });
    await useSettings.getState().load();
    expect(useSettings.getState().uiScale).toBe(125);

    mockGet.mockResolvedValue({ uiScale: 9000 });
    await useSettings.getState().load();
    expect(useSettings.getState().uiScale).toBe(150);

    mockGet.mockResolvedValue({});
    await useSettings.getState().load();
    expect(useSettings.getState().uiScale).toBe(100);
  });

  it("restores a persisted screenReaderMode, and defaults on when absent", async () => {
    mockGet.mockResolvedValue({ screenReaderMode: false });
    await useSettings.getState().load();
    expect(useSettings.getState().screenReaderMode).toBe(false);

    mockGet.mockResolvedValue({ terminalFontSize: 18 });
    await useSettings.getState().load();
    expect(useSettings.getState().screenReaderMode).toBe(true);
  });

  it("restores a persisted terminalTheme, and defaults when absent", async () => {
    mockGet.mockResolvedValue({ terminalTheme: "gruvbox-dark" });
    await useSettings.getState().load();
    expect(useSettings.getState().terminalTheme).toBe("gruvbox-dark");

    mockGet.mockResolvedValue({ terminalFontSize: 18 });
    await useSettings.getState().load();
    expect(useSettings.getState().terminalTheme).toBe("atelier-dark");
  });

  it("restores a persisted systemDarkTheme, and defaults when absent", async () => {
    mockGet.mockResolvedValue({ terminalTheme: "system", systemDarkTheme: "tokyo-night" });
    await useSettings.getState().load();
    expect(useSettings.getState().systemDarkTheme).toBe("tokyo-night");

    mockGet.mockResolvedValue({ terminalTheme: "system" });
    await useSettings.getState().load();
    expect(useSettings.getState().systemDarkTheme).toBe("atelier-dark");
  });

  it("merges partial saved settings with defaults", async () => {
    mockGet.mockResolvedValue({ terminalFontSize: 18 });
    await useSettings.getState().load();
    const state = useSettings.getState();
    expect(state.terminalFontSize).toBe(18);
    expect(state.defaultAgentId).toBe("claude");
  });

  it("uses all saved settings when fully populated", async () => {
    mockGet.mockResolvedValue({ defaultAgentId: "claude", terminalFontSize: 12 });
    await useSettings.getState().load();
    const state = useSettings.getState();
    expect(state.terminalFontSize).toBe(12);
    expect(state.defaultAgentId).toBe("claude");
  });

  it("sets loaded to true after completing", async () => {
    mockGet.mockResolvedValue(null);
    expect(useSettings.getState().loaded).toBe(false);
    await useSettings.getState().load();
    expect(useSettings.getState().loaded).toBe(true);
  });

});

describe("useSettings.update", () => {
  it("patches state immediately", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ terminalFontSize: 16 });
    expect(useSettings.getState().terminalFontSize).toBe(16);
  });

  it("calls store.set with full current settings", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ terminalFontSize: 16 });
    expect(mockSet).toHaveBeenCalledWith("settings", {
      defaultAgentId: "claude",
      terminalFontSize: 16,
      uiScale: 100,
      terminalTheme: "atelier-dark",
      terminalScrollback: 10_000,
      copyOnSelect: false,
      systemDarkTheme: "atelier-dark",
      screenReaderMode: true,
      notifications: DEFAULT_NOTIFICATIONS,
      defaultLaunchOptions: { model: "sonnet", planMode: false },
      previewBrowserPath: undefined,
      localWorkspaceRoot: undefined,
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
    });
  });

  it("calls store.save after setting", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ terminalFontSize: 16 });
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("persists terminalTheme locally", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ terminalTheme: "tokyo-night" });
    expect(useSettings.getState().terminalTheme).toBe("tokyo-night");
  });

  it("persists screenReaderMode locally", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ screenReaderMode: false });
    expect(useSettings.getState().screenReaderMode).toBe(false);
  });

  it("persists turning screenReaderMode back on", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ screenReaderMode: false });
    await useSettings.getState().update({ screenReaderMode: true });
    expect(useSettings.getState().screenReaderMode).toBe(true);
  });
});

describe("useSettings notifications", () => {
  it("defaults: notifications enabled, sound off", async () => {
    mockGet.mockResolvedValue(null);
    await useSettings.getState().load();
    const n = useSettings.getState().notifications;
    expect(n.enabled).toBe(true);
    expect(n.onBlocked).toBe(true);
    expect(n.onDone).toBe(true);
    expect(n.onExited).toBe(true);
    expect(n.toast).toBe(true);
    expect(n.system).toBe(true);
    expect(n.systemOnlyWhenUnfocused).toBe(true);
    expect(n.sound).toBe(false);
  });

  it("update persists notifications and round-trips on reload", async () => {
    mockGet.mockResolvedValue(null);
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().load();
    const next = { ...useSettings.getState().notifications, sound: true, system: false };
    await useSettings.getState().update({ notifications: next });
    expect(useSettings.getState().notifications.sound).toBe(true);
    mockGet.mockResolvedValue({ notifications: next });
    await useSettings.getState().load();
    expect(useSettings.getState().notifications.sound).toBe(true);
    expect(useSettings.getState().notifications.system).toBe(false);
  });

  it("load backfills missing notification keys from defaults", async () => {
    mockGet.mockResolvedValue({ notifications: { enabled: false } });
    await useSettings.getState().load();
    const n = useSettings.getState().notifications;
    expect(n.enabled).toBe(false);
    expect(n.sound).toBe(false);
    expect(n.onBlocked).toBe(true);
    expect(n.onExited).toBe(true);
  });
});

describe("useSettings defaultLaunchOptions", () => {
  it("persists and exposes defaultLaunchOptions", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ defaultLaunchOptions: { model: "sonnet", planMode: true } });
    expect(useSettings.getState().defaultLaunchOptions).toEqual({ model: "sonnet", planMode: true });
  });

  it("restores a persisted defaultLaunchOptions on load", async () => {
    mockGet.mockResolvedValue({ defaultLaunchOptions: { model: "haiku", planMode: true } });
    await useSettings.getState().load();
    expect(useSettings.getState().defaultLaunchOptions).toEqual({ model: "haiku", planMode: true });
  });
});

describe("telemetryEnabled", () => {
  it("defaults to false", () => {
    expect(useSettings.getState().telemetryEnabled).toBe(false);
  });

  it("syncs Sentry's enabled flag on load", async () => {
    mockGet.mockResolvedValue({ telemetryEnabled: true });
    await useSettings.getState().load();
    expect(mockSetSentryEnabled).toHaveBeenCalledWith(true);
  });

  it("syncs Sentry's enabled flag when toggled via update()", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ telemetryEnabled: true });
    expect(mockSetSentryEnabled).toHaveBeenCalledWith(true);
  });

  it("does not touch Sentry's enabled flag for unrelated updates", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ terminalFontSize: 16 });
    expect(mockSetSentryEnabled).not.toHaveBeenCalled();
  });
});

describe("previewBrowserPath", () => {
  it("defaults to undefined", () => {
    expect(useSettings.getState().previewBrowserPath).toBeUndefined();
  });

  it("persists previewBrowserPath through update()", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ previewBrowserPath: "C:\\custom\\msedge.exe" });
    expect(useSettings.getState().previewBrowserPath).toBe("C:\\custom\\msedge.exe");
    expect(mockSet).toHaveBeenCalledWith("settings", expect.objectContaining({ previewBrowserPath: "C:\\custom\\msedge.exe" }));
  });

  it("restores a saved previewBrowserPath on load()", async () => {
    mockGet.mockResolvedValueOnce({ previewBrowserPath: "C:\\saved\\msedge.exe" });
    await useSettings.getState().load();
    expect(useSettings.getState().previewBrowserPath).toBe("C:\\saved\\msedge.exe");
  });
});

describe("localWorkspaceRoot", () => {
  it("persists localWorkspaceRoot through update()", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ localWorkspaceRoot: "/home/me/src" });
    expect(mockSet).toHaveBeenCalledWith("settings", expect.objectContaining({ localWorkspaceRoot: "/home/me/src" }));
  });

  it("restores a saved localWorkspaceRoot on load()", async () => {
    mockGet.mockResolvedValueOnce({ localWorkspaceRoot: "/srv/work" });
    await useSettings.getState().load();
    expect(useSettings.getState().localWorkspaceRoot).toBe("/srv/work");
  });
});

describe("lastSeenVersion", () => {
  it("defaults to undefined", () => {
    expect(useSettings.getState().lastSeenVersion).toBeUndefined();
  });

  it("persists lastSeenVersion through update()", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ lastSeenVersion: "2.0.16" });
    expect(useSettings.getState().lastSeenVersion).toBe("2.0.16");
    expect(mockSet).toHaveBeenCalledWith("settings", expect.objectContaining({ lastSeenVersion: "2.0.16" }));
  });

  it("restores a saved lastSeenVersion on load()", async () => {
    mockGet.mockResolvedValueOnce({ lastSeenVersion: "2.0.15" });
    await useSettings.getState().load();
    expect(useSettings.getState().lastSeenVersion).toBe("2.0.15");
  });
});

describe("checkUpdates", () => {
  it("defaults to on when nothing is saved", async () => {
    mockGet.mockResolvedValueOnce({});
    await useSettings.getState().load();
    expect(useSettings.getState().checkUpdates).toBe(true);
  });

  it("persists turning it off through update()", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ checkUpdates: false });
    expect(mockSet).toHaveBeenCalledWith("settings", expect.objectContaining({ checkUpdates: false }));
  });
});

describe("onboardingTipsDismissed", () => {
  it("defaults to false", () => {
    expect(useSettings.getState().onboardingTipsDismissed).toBe(false);
  });

  it("persists a dismissal through update()", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ onboardingTipsDismissed: true });
    expect(mockSet).toHaveBeenCalledWith("settings", expect.objectContaining({ onboardingTipsDismissed: true }));
  });

  it("restores a saved dismissal on load()", async () => {
    mockGet.mockResolvedValueOnce({ onboardingTipsDismissed: true });
    await useSettings.getState().load();
    expect(useSettings.getState().onboardingTipsDismissed).toBe(true);
  });
});

describe("billingPlan", () => {
  it("defaults to apiCredits", () => {
    expect(useSettings.getState().billingPlan).toBe("apiCredits");
  });

  it("persists billingPlan through update()", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ billingPlan: "subscription" });
    expect(useSettings.getState().billingPlan).toBe("subscription");
    expect(mockSet).toHaveBeenCalledWith("settings", expect.objectContaining({ billingPlan: "subscription" }));
  });

  it("restores a saved billingPlan on load()", async () => {
    mockGet.mockResolvedValueOnce({ billingPlan: "subscription" });
    await useSettings.getState().load();
    expect(useSettings.getState().billingPlan).toBe("subscription");
  });
});

describe("usageBudgetUsd", () => {
  it("defaults to 0, disabling the budget meter", async () => {
    mockGet.mockResolvedValue(null);
    await useSettings.getState().load();
    expect(useSettings.getState().usageBudgetUsd).toBe(0);
  });

  it("persists usageBudgetUsd through update() and round-trips on reload", async () => {
    mockGet.mockResolvedValue(null);
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().load();
    await useSettings.getState().update({ usageBudgetUsd: 75 });
    expect(useSettings.getState().usageBudgetUsd).toBe(75);
    expect(mockSet).toHaveBeenCalledWith("settings", expect.objectContaining({ usageBudgetUsd: 75 }));

    mockGet.mockResolvedValue({ usageBudgetUsd: 75 });
    await useSettings.getState().load();
    expect(useSettings.getState().usageBudgetUsd).toBe(75);
  });

  it("restores a saved usageBudgetUsd on load()", async () => {
    mockGet.mockResolvedValueOnce({ usageBudgetUsd: 120 });
    await useSettings.getState().load();
    expect(useSettings.getState().usageBudgetUsd).toBe(120);
  });
});

describe("layout", () => {
  it("defaults to the collapsed panel, expanded sidebar, workspace view", () => {
    expect(useSettings.getState().layout).toEqual(DEFAULT_LAYOUT);
  });

  it("load() merges a partial saved layout with defaults", async () => {
    mockGet.mockResolvedValue({ layout: { sidebarWidth: 260, sidebarCollapsed: true } });
    await useSettings.getState().load();
    expect(useSettings.getState().layout).toEqual({
      ...DEFAULT_LAYOUT,
      sidebarWidth: 260,
      sidebarCollapsed: true,
    });
  });

  it("load() restores a fully populated saved layout", async () => {
    const saved = {
      sidebarWidth: 200,
      panelWidth: 400,
      sidebarCollapsed: true,
      collapsedSidebarGroups: ["local"],
      mainView: { kind: "settings" as const, tab: "about" },
      panelCollapsedByWorkspace: { ws1: false },
      panelActiveTabByWorkspace: { ws1: "diff" },
      panelActiveRootByWorkspace: { ws1: "/repo/backend" },
      gitPanelSectionsCollapsedByWorkspace: { ws1: { branches: false } },
      recentFilesCollapsed: true,
      lastSettingsTab: "about",
    };
    mockGet.mockResolvedValue({ layout: saved });
    await useSettings.getState().load();
    expect(useSettings.getState().layout).toEqual(saved);
  });

  it("load() applies defaults when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useSettings.getState().load();
    expect(useSettings.getState().layout).toEqual(DEFAULT_LAYOUT);
  });

  it("updateLayout does not persist to disk before load() has hydrated the rest of settings", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    expect(useSettings.getState().loaded).toBe(false);
    await useSettings.getState().updateLayout({ sidebarCollapsed: true });
    expect(useSettings.getState().layout.sidebarCollapsed).toBe(true);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("updateLayout patches state immediately", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().updateLayout({ sidebarCollapsed: true });
    expect(useSettings.getState().layout.sidebarCollapsed).toBe(true);
  });

  it("updateLayout persists the full settings object under the same key", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    useSettings.setState({ loaded: true });
    await useSettings.getState().updateLayout({ sidebarCollapsed: true });
    expect(mockSet).toHaveBeenCalledWith(
      "settings",
      expect.objectContaining({ layout: { ...DEFAULT_LAYOUT, sidebarCollapsed: true } }),
    );
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("logs rather than throws when the disk write fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    useSettings.setState({ loaded: true });
    mockSet.mockRejectedValue(new Error("disk full"));
    await expect(useSettings.getState().updateLayout({ sidebarCollapsed: true })).resolves.toBeUndefined();
    expect(consoleError).toHaveBeenCalledWith("Failed to persist settings", expect.any(Error));
    consoleError.mockRestore();
  });

  it("updateLayout merges the patch onto the existing layout rather than replacing it", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().updateLayout({ sidebarWidth: 200 });
    await useSettings.getState().updateLayout({ panelWidth: 500 });
    expect(useSettings.getState().layout).toEqual({
      ...DEFAULT_LAYOUT,
      sidebarWidth: 200,
      panelWidth: 500,
    });
  });

  describe("debounced persistence", () => {
    beforeEach(() => {
      useSettings.setState({ loaded: true });
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("applies the state patch immediately but defers the disk write", async () => {
      mockSet.mockResolvedValue(undefined);
      mockSave.mockResolvedValue(undefined);
      void useSettings.getState().updateLayout({ sidebarWidth: 260 }, { debounce: true });
      expect(useSettings.getState().layout.sidebarWidth).toBe(260);
      expect(mockSet).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(300);
      expect(mockSet).toHaveBeenCalledTimes(1);
    });

    it("coalesces rapid successive debounced calls into a single write", async () => {
      mockSet.mockResolvedValue(undefined);
      mockSave.mockResolvedValue(undefined);
      void useSettings.getState().updateLayout({ sidebarWidth: 200 }, { debounce: true });
      void useSettings.getState().updateLayout({ sidebarWidth: 210 }, { debounce: true });
      void useSettings.getState().updateLayout({ sidebarWidth: 220 }, { debounce: true });

      await vi.advanceTimersByTimeAsync(300);
      expect(mockSet).toHaveBeenCalledTimes(1);
      expect(mockSet).toHaveBeenCalledWith(
        "settings",
        expect.objectContaining({ layout: expect.objectContaining({ sidebarWidth: 220 }) }),
      );
    });

    it("a non-debounced call cancels a pending debounced write and persists the merged state itself", async () => {
      mockSet.mockResolvedValue(undefined);
      mockSave.mockResolvedValue(undefined);
      void useSettings.getState().updateLayout({ sidebarWidth: 260 }, { debounce: true });
      await useSettings.getState().updateLayout({ panelWidth: 400 });
      expect(mockSet).toHaveBeenCalledTimes(1);
      expect(useSettings.getState().layout.sidebarWidth).toBe(260);
      expect(useSettings.getState().layout.panelWidth).toBe(400);
    });

    it("does not persist a debounced write scheduled before load() completes", async () => {
      useSettings.setState({ loaded: false });
      mockSet.mockResolvedValue(undefined);
      mockSave.mockResolvedValue(undefined);
      void useSettings.getState().updateLayout({ sidebarWidth: 260 }, { debounce: true });
      // The in-memory patch still applies immediately — only the disk write is skipped.
      expect(useSettings.getState().layout.sidebarWidth).toBe(260);

      await vi.advanceTimersByTimeAsync(300);
      expect(mockSet).not.toHaveBeenCalled();
    });
  });

  describe("flushLayoutPersist", () => {
    beforeEach(() => {
      useSettings.setState({ loaded: true });
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("persists a pending debounced write immediately instead of waiting", async () => {
      mockSet.mockResolvedValue(undefined);
      mockSave.mockResolvedValue(undefined);
      void useSettings.getState().updateLayout({ sidebarWidth: 260 }, { debounce: true });
      await useSettings.getState().flushLayoutPersist();
      expect(mockSet).toHaveBeenCalledTimes(1);
      expect(mockSet).toHaveBeenCalledWith(
        "settings",
        expect.objectContaining({ layout: expect.objectContaining({ sidebarWidth: 260 }) }),
      );

      await vi.advanceTimersByTimeAsync(300);
      expect(mockSet).toHaveBeenCalledTimes(1);
    });

    it("is a no-op when there is no pending debounced write", async () => {
      mockSet.mockResolvedValue(undefined);
      mockSave.mockResolvedValue(undefined);
      await useSettings.getState().flushLayoutPersist();
      expect(mockSet).not.toHaveBeenCalled();
    });
  });
});

describe("clearWorkspaceLayout", () => {
  it("removes only the given workspace's panel state", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().updateLayout({
      panelCollapsedByWorkspace: { ws1: false, ws2: true },
      panelActiveTabByWorkspace: { ws1: "diff", ws2: "files" },
      panelActiveRootByWorkspace: { ws1: "/repo/a", ws2: "/repo/b" },
      gitPanelSectionsCollapsedByWorkspace: { ws1: { branches: false }, ws2: { branches: true } },
    });
    await useSettings.getState().clearWorkspaceLayout("ws1");
    expect(useSettings.getState().layout.panelCollapsedByWorkspace).toEqual({ ws2: true });
    expect(useSettings.getState().layout.panelActiveTabByWorkspace).toEqual({ ws2: "files" });
    expect(useSettings.getState().layout.panelActiveRootByWorkspace).toEqual({ ws2: "/repo/b" });
    expect(useSettings.getState().layout.gitPanelSectionsCollapsedByWorkspace).toEqual({
      ws2: { branches: true },
    });
  });

  it("removes only the given workspace's root selection when nothing else is stored", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().updateLayout({
      panelActiveRootByWorkspace: { ws1: "/repo/a" },
    });
    await useSettings.getState().clearWorkspaceLayout("ws1");
    expect(useSettings.getState().layout.panelActiveRootByWorkspace).toEqual({});
  });

  it("is a no-op when the workspace has no stored panel state", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().clearWorkspaceLayout("unknown-ws");
    expect(mockSet).not.toHaveBeenCalled();
  });
});
