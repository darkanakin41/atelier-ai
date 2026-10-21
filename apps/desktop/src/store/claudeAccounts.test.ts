import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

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

const { useClaudeAccounts, useHostProfiles } = await import("./claudeAccounts");
const { NO_PROFILES } = await import("@/lib/claudeProfiles");

const WORK = { id: "p-1", label: "Work", configDir: "/home/u/.claude-work" };

beforeEach(() => {
  useClaudeAccounts.setState({ profiles: {} });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
});

describe("useClaudeAccounts.load", () => {
  it("defaults to no accounts when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useClaudeAccounts.getState().load();
    expect(useClaudeAccounts.getState().profiles).toEqual({});
  });

  it("restores persisted accounts", async () => {
    mockGet.mockResolvedValue({ prod: [WORK] });
    await useClaudeAccounts.getState().load();
    expect(mockGet).toHaveBeenCalledWith("profiles");
    expect(useClaudeAccounts.getState().profiles).toEqual({ prod: [WORK] });
  });
});

describe("useClaudeAccounts.addProfile", () => {
  it("appends to the host's list and persists the whole map", async () => {
    useClaudeAccounts.setState({ profiles: { local: [WORK] } });
    await useClaudeAccounts.getState().addProfile("prod", "Socios", "/home/u/.claude-socios");

    const { profiles } = useClaudeAccounts.getState();
    expect(profiles.local).toEqual([WORK]);
    expect(profiles.prod).toEqual([{ id: expect.any(String), label: "Socios", configDir: "/home/u/.claude-socios" }]);
    expect(mockSet).toHaveBeenCalledWith("profiles", profiles);
    expect(mockSave).toHaveBeenCalledOnce();
  });

  it("gives each account a distinct id", async () => {
    await useClaudeAccounts.getState().addProfile("local", "A", "C:\\a");
    await useClaudeAccounts.getState().addProfile("local", "B", "C:\\b");
    const [a, b] = useClaudeAccounts.getState().profiles.local;
    expect(a.id).not.toBe(b.id);
  });
});

describe("useClaudeAccounts.removeProfile", () => {
  it("drops only that account and persists", async () => {
    const other = { id: "p-2", label: "Other", configDir: "/x" };
    useClaudeAccounts.setState({ profiles: { prod: [WORK, other] } });
    await useClaudeAccounts.getState().removeProfile("prod", "p-1");
    expect(useClaudeAccounts.getState().profiles.prod).toEqual([other]);
    expect(mockSet).toHaveBeenCalledWith("profiles", { prod: [other] });
  });

  it("is a no-op list for a host with no accounts", async () => {
    await useClaudeAccounts.getState().removeProfile("prod", "p-1");
    expect(useClaudeAccounts.getState().profiles.prod).toEqual([]);
  });
});

describe("useHostProfiles", () => {
  it("returns the host's accounts, keyed local when no host is given", () => {
    useClaudeAccounts.setState({ profiles: { local: [WORK] } });
    expect(renderHook(() => useHostProfiles()).result.current).toEqual([WORK]);
  });

  it("returns the stable empty list for a host with none", () => {
    expect(renderHook(() => useHostProfiles("prod")).result.current).toBe(NO_PROFILES);
  });
});
