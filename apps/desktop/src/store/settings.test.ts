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

beforeEach(() => {
  useSettings.setState({ defaultAgentId: "claude" as const, terminalFontSize: 14, loaded: false });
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
    expect(state.loaded).toBe(true);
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

  it("silently continues when backend setPreference fails", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    mockSetPreference.mockRejectedValue(new Error("offline"));
    await expect(useSettings.getState().update({ defaultAgentId: "claude" })).resolves.toBeUndefined();
  });
});
