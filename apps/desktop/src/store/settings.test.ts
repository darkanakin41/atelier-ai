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

// Import after mock is set up
const { useSettings } = await import("./settings");

beforeEach(() => {
  useSettings.setState({ defaultAgentId: "claude" as const, terminalFontSize: 14, loaded: false });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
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
});
