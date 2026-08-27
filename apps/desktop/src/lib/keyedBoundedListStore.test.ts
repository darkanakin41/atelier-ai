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

const { boundedPrepend, createKeyedBoundedListStore } = await import("./keyedBoundedListStore");

beforeEach(() => {
  mockGet.mockReset();
  mockSet.mockReset().mockResolvedValue(undefined);
  mockSave.mockReset().mockResolvedValue(undefined);
});

describe("boundedPrepend", () => {
  it("prepends onto an empty list", () => {
    expect(boundedPrepend<string>([], "a", 5, (s) => s)).toEqual(["a"]);
  });

  it("prepends new items most-recent-first", () => {
    const result = boundedPrepend(["a"], "b", 5, (s) => s);
    expect(result).toEqual(["b", "a"]);
  });

  it("deduplicates by key, moving the existing entry to front", () => {
    const result = boundedPrepend(["a", "b"], "a", 5, (s) => s);
    expect(result).toEqual(["a", "b"]);
  });

  it("caps the list at max, dropping the oldest entries", () => {
    const result = boundedPrepend(["a", "b", "c"], "d", 3, (s) => s);
    expect(result).toEqual(["d", "a", "b"]);
  });

  it("dedupes by a derived key, not object identity", () => {
    type Item = { id: string; label: string };
    const list: Item[] = [{ id: "1", label: "old" }];
    const result = boundedPrepend(list, { id: "1", label: "new" }, 5, (i) => i.id);
    expect(result).toEqual([{ id: "1", label: "new" }]);
  });
});

describe("createKeyedBoundedListStore", () => {
  function makeStore() {
    return createKeyedBoundedListStore<string, "items", "add">({
      entriesField: "items",
      addMethod: "add",
      fileName: "test-store.json",
      storageKey: "items",
      max: 3,
      dedupeKey: (s) => s,
    });
  }

  it("exposes the configured entries field name, starting empty", () => {
    const useStore = makeStore();
    expect(useStore.getState().items).toEqual({});
    expect(useStore.getState().loaded).toBe(false);
  });

  it("load() restores persisted entries under the configured storage key", async () => {
    mockGet.mockResolvedValue({ host1: ["a"] });
    const useStore = makeStore();
    await useStore.getState().load();
    expect(mockGet).toHaveBeenCalledWith("items");
    expect(useStore.getState().items).toEqual({ host1: ["a"] });
    expect(useStore.getState().loaded).toBe(true);
  });

  it("exposes the configured add-method name and records under a key", () => {
    const useStore = makeStore();
    useStore.getState().add("host1", "a");
    expect(useStore.getState().items["host1"]).toEqual(["a"]);
  });

  it("persists via the configured storage key after adding", async () => {
    const useStore = makeStore();
    useStore.getState().add("host1", "a");
    expect(mockSet).toHaveBeenCalledWith("items", { host1: ["a"] });
    await Promise.resolve();
    await Promise.resolve();
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("caps and dedupes per key independently of other keys", () => {
    const useStore = makeStore();
    useStore.getState().add("host1", "a");
    useStore.getState().add("host1", "b");
    useStore.getState().add("host1", "c");
    useStore.getState().add("host1", "d");
    useStore.getState().add("host2", "x");
    expect(useStore.getState().items["host1"]).toEqual(["d", "c", "b"]);
    expect(useStore.getState().items["host2"]).toEqual(["x"]);
  });

  it("clear() removes a key entirely and persists the pruned map", async () => {
    const useStore = makeStore();
    useStore.getState().add("host1", "a");
    mockSet.mockClear();
    useStore.getState().clear("host1");
    expect(useStore.getState().items).not.toHaveProperty("host1");
    expect(mockSet).toHaveBeenCalledWith("items", {});
  });

  it("clear() is a no-op for an unknown key", () => {
    const useStore = makeStore();
    useStore.getState().add("host1", "a");
    mockSet.mockClear();
    const before = useStore.getState();
    useStore.getState().clear("nonexistent");
    expect(useStore.getState()).toBe(before);
    expect(mockSet).not.toHaveBeenCalled();
  });
});
