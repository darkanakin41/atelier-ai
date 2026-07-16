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

const { useClaudeAccounts } = await import("./claudeAccounts");

beforeEach(() => {
  useClaudeAccounts.setState({ hostActiveAccount: {} });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
});

describe("useClaudeAccounts.load", () => {
  it("defaults to an empty map when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useClaudeAccounts.getState().load();
    const state = useClaudeAccounts.getState();
    expect(state.hostActiveAccount).toEqual({});
  });

  it("restores a persisted mapping", async () => {
    mockGet.mockResolvedValue({ local: "acc-1", prod: "acc-2" });
    await useClaudeAccounts.getState().load();
    expect(useClaudeAccounts.getState().hostActiveAccount).toEqual({ local: "acc-1", prod: "acc-2" });
  });
});

describe("useClaudeAccounts.setHostActiveAccount", () => {
  it("optimistically sets state and persists the full map", async () => {
    useClaudeAccounts.setState({ hostActiveAccount: { local: "acc-1" } });
    await useClaudeAccounts.getState().setHostActiveAccount("prod", "acc-2");
    expect(useClaudeAccounts.getState().hostActiveAccount).toEqual({ local: "acc-1", prod: "acc-2" });
    expect(mockSet).toHaveBeenCalledWith("hostActiveAccount", { local: "acc-1", prod: "acc-2" });
    expect(mockSave).toHaveBeenCalledOnce();
  });

  it("overwrites an existing entry for the same host", async () => {
    useClaudeAccounts.setState({ hostActiveAccount: { local: "acc-1" } });
    await useClaudeAccounts.getState().setHostActiveAccount("local", "acc-2");
    expect(useClaudeAccounts.getState().hostActiveAccount).toEqual({ local: "acc-2" });
  });
});
