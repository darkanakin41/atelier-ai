import { describe, it, expect, vi } from "vitest";
import type { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "./lazyStorePersist";

function makeStore(): LazyStore {
  return {
    get: vi.fn(),
    set: vi.fn(),
    save: vi.fn(),
  } as unknown as LazyStore;
}

describe("getPersisted", () => {
  it("returns the stored value when present", async () => {
    const store = makeStore();
    (store.get as ReturnType<typeof vi.fn>).mockResolvedValue({ a: 1 });

    const result = await getPersisted(store, "key", { a: 0 });

    expect(store.get).toHaveBeenCalledWith("key");
    expect(result).toEqual({ a: 1 });
  });

  it("returns the fallback when the key is absent", async () => {
    const store = makeStore();
    (store.get as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    const result = await getPersisted(store, "key", { a: 0 });

    expect(result).toEqual({ a: 0 });
  });

  it("returns the fallback when the stored value is null", async () => {
    const store = makeStore();
    (store.get as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    const result = await getPersisted(store, "key", "fallback");

    expect(result).toBe("fallback");
  });
});

describe("setPersisted", () => {
  it("writes the value then saves, in order", async () => {
    const store = makeStore();
    const calls: string[] = [];
    (store.set as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      calls.push("set");
    });
    (store.save as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      calls.push("save");
    });

    await setPersisted(store, "key", { a: 1 });

    expect(store.set).toHaveBeenCalledWith("key", { a: 1 });
    expect(store.save).toHaveBeenCalledOnce();
    expect(calls).toEqual(["set", "save"]);
  });
});
