import { describe, it, expect, vi, beforeEach } from "vitest";
import type { LazyStore } from "@tauri-apps/plugin-store";
import { removeAndPersist } from "./removeAndPersist";

const mockSet = vi.fn();
const mockSave = vi.fn();
const store = { set: mockSet, save: mockSave } as unknown as LazyStore;

beforeEach(() => {
  mockSet.mockReset().mockResolvedValue(undefined);
  mockSave.mockReset().mockResolvedValue(undefined);
});

describe("removeAndPersist", () => {
  it("applies the next state and persists it", async () => {
    const setState = vi.fn();
    await removeAndPersist(store, "key", { id: "a" }, [{ id: "b" }], () => [{ id: "b" }], setState);
    expect(setState).toHaveBeenCalledWith([{ id: "b" }]);
    expect(mockSet).toHaveBeenCalledWith("key", [{ id: "b" }]);
    expect(mockSave).toHaveBeenCalled();
  });

  it("restores the removed item into the current state and rethrows when persistence fails", async () => {
    mockSet.mockRejectedValueOnce(new Error("disk full"));
    const setState = vi.fn();
    const getCurrent = vi.fn(() => [{ id: "b" }, { id: "c" }]);
    await expect(
      removeAndPersist(store, "key", { id: "a" }, [{ id: "b" }], getCurrent, setState),
    ).rejects.toThrow("disk full");
    expect(setState).toHaveBeenLastCalledWith([{ id: "b" }, { id: "c" }, { id: "a" }]);
    expect(mockSet).toHaveBeenLastCalledWith("key", [{ id: "b" }, { id: "c" }, { id: "a" }]);
  });

  it("re-syncs to the current state without re-adding anything when the removed item is undefined", async () => {
    mockSet.mockRejectedValueOnce(new Error("disk full"));
    const setState = vi.fn();
    const getCurrent = vi.fn(() => [{ id: "b" }]);
    await expect(
      removeAndPersist(store, "key", undefined, [{ id: "b" }], getCurrent, setState),
    ).rejects.toThrow("disk full");
    expect(setState).toHaveBeenLastCalledWith([{ id: "b" }]);
    expect(mockSet).toHaveBeenLastCalledWith("key", [{ id: "b" }]);
  });
});
