import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockGet, mockSet, mockSave } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockSave: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = mockGet;
    set = mockSet;
    save = mockSave;
  },
}));

const { mockGetPreferences, mockSetPreference } = vi.hoisted(() => ({
  mockGetPreferences: vi.fn(),
  mockSetPreference: vi.fn(),
}));

vi.mock("./backend", () => ({
  useBackend: {
    getState: () => ({
      client: {
        getPreferences: mockGetPreferences,
        setPreference: mockSetPreference,
      },
    }),
  },
}));

const { useSettings } = await import("./settings");

const DEFAULT_NOTIFICATIONS = {
  enabled: true,
  onBlocked: true,
  onDone: true,
  toast: true,
  system: true,
  systemOnlyWhenUnfocused: true,
  sound: false,
};

beforeEach(() => {
  useSettings.setState({
    defaultAgentId: "claude" as const,
    terminalFontSize: 14,
    notifications: DEFAULT_NOTIFICATIONS,
    deterministicStatus: false,
    statusHooks: { local: false, hosts: [] },
    defaultLaunchOptions: { model: "sonnet", planMode: false },
    loaded: false,
  });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
  mockGetPreferences.mockReset().mockRejectedValue(new Error("offline"));
  mockSetPreference.mockReset().mockResolvedValue({});
});

describe("useSettings.load", () => {
  it("applies defaults when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useSettings.getState().load();
    const state = useSettings.getState();
    expect(state.defaultAgentId).toBe("claude");
    expect(state.terminalFontSize).toBe(14);
    expect(state.terminalTheme).toBe("atelier-dark");
    expect(state.loaded).toBe(true);
  });

  it("restores a persisted terminalTheme, and defaults when absent", async () => {
    mockGet.mockResolvedValue({ terminalTheme: "gruvbox-dark" });
    await useSettings.getState().load();
    expect(useSettings.getState().terminalTheme).toBe("gruvbox-dark");

    mockGet.mockResolvedValue({ terminalFontSize: 18 });
    await useSettings.getState().load();
    expect(useSettings.getState().terminalTheme).toBe("atelier-dark");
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

  it("merges workspace.default_agent from backend preferences", async () => {
    mockGet.mockResolvedValue(null);
    mockGetPreferences.mockResolvedValue({ "workspace.default_agent": "claude" });
    await useSettings.getState().load();
    expect(useSettings.getState().defaultAgentId).toBe("claude");
  });

  it("falls back to local value when backend is unreachable", async () => {
    mockGet.mockResolvedValue({ defaultAgentId: "claude" });
    mockGetPreferences.mockRejectedValue(new Error("offline"));
    await useSettings.getState().load();
    expect(useSettings.getState().defaultAgentId).toBe("claude");
  });

  it("ignores non-string workspace.default_agent from backend", async () => {
    mockGet.mockResolvedValue({ defaultAgentId: "claude" });
    mockGetPreferences.mockResolvedValue({ "workspace.default_agent": 42 });
    await useSettings.getState().load();
    expect(useSettings.getState().defaultAgentId).toBe("claude");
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
      terminalTheme: "atelier-dark",
      notifications: DEFAULT_NOTIFICATIONS,
      deterministicStatus: false,
      statusHooks: { local: false, hosts: [] },
      defaultLaunchOptions: { model: "sonnet", planMode: false },
    });
  });

  it("calls store.save after setting", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ terminalFontSize: 16 });
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("PUTs workspace.default_agent to backend when defaultAgentId changes", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ defaultAgentId: "claude" });
    expect(mockSetPreference).toHaveBeenCalledWith("workspace.default_agent", "claude");
  });

  it("does not call setPreference when only terminalFontSize changes", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ terminalFontSize: 18 });
    expect(mockSetPreference).not.toHaveBeenCalled();
  });

  it("persists terminalTheme locally without touching the backend", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ terminalTheme: "tokyo-night" });
    expect(useSettings.getState().terminalTheme).toBe("tokyo-night");
    expect(mockSetPreference).not.toHaveBeenCalled();
  });

  it("silently continues when backend setPreference fails", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    mockSetPreference.mockRejectedValue(new Error("offline"));
    await expect(useSettings.getState().update({ defaultAgentId: "claude" })).resolves.toBeUndefined();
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

describe("useSettings deterministicStatus + statusHooks", () => {
  it("persists deterministicStatus and statusHooks", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useSettings.getState().update({ deterministicStatus: true, statusHooks: { local: true, hosts: ["h1"] } });
    expect(useSettings.getState().deterministicStatus).toBe(true);
    expect(useSettings.getState().statusHooks).toEqual({ local: true, hosts: ["h1"] });
    expect(mockSet).toHaveBeenCalledWith(
      "settings",
      expect.objectContaining({
        deterministicStatus: true,
        statusHooks: { local: true, hosts: ["h1"] },
      }),
    );
  });

  it("load deep-merges partial statusHooks with defaults", async () => {
    mockGet.mockResolvedValue({ statusHooks: { hosts: ["h2"] } });
    await useSettings.getState().load();
    expect(useSettings.getState().statusHooks).toEqual({ local: false, hosts: ["h2"] });
  });

  it("defaults: deterministicStatus false, statusHooks local false, no hosts", async () => {
    mockGet.mockResolvedValue(null);
    await useSettings.getState().load();
    expect(useSettings.getState().deterministicStatus).toBe(false);
    expect(useSettings.getState().statusHooks).toEqual({ local: false, hosts: [] });
  });
});
