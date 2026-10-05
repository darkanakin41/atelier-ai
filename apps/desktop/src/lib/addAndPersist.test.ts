import { describe, it, expect, vi, beforeEach } from "vitest";
import type { LazyStore } from "@tauri-apps/plugin-store";
import { addAndPersist } from "./addAndPersist";

const mockSet = vi.fn();
const mockSave = vi.fn();
const store = { set: mockSet, save: mockSave } as unknown as LazyStore;

beforeEach(() => {
  mockSet.mockReset().mockResolvedValue(undefined);
  mockSave.mockReset().mockResolvedValue(undefined);
});

describe("addAndPersist", () => {
  it("appends the item to the current state and persists it", async () => {
    const setState = vi.fn();
    const added = { id: "b" };
    await addAndPersist(store, "key", added, () => [{ id: "a" }], setState);
    expect(setState).toHaveBeenCalledWith([{ id: "a" }, added]);
    expect(mockSet).toHaveBeenCalledWith("key", [{ id: "a" }, added]);
    expect(mockSave).toHaveBeenCalled();
  });

  it("removes the item from the current state, re-syncs the store, and rethrows when persistence fails", async () => {
    mockSave.mockRejectedValueOnce(new Error("disk full"));
    const added = { id: "b" };
    let state: { id: string }[] = [{ id: "a" }];
    const setState = vi.fn((items: { id: string }[]) => {
      state = items;
    });
    await expect(addAndPersist(store, "key", added, () => state, setState)).rejects.toThrow("disk full");
    expect(state).toEqual([{ id: "a" }]);
    expect(mockSet).toHaveBeenLastCalledWith("key", [{ id: "a" }]);
  });
});
