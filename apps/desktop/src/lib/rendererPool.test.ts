import { describe, it, expect, vi } from "vitest";
import { RendererPool } from "./rendererPool";

function slot() {
  return { onAcquire: vi.fn(), onEvict: vi.fn() };
}

describe("RendererPool", () => {
  it("acquires a renderer for a registered, visible key under cap", () => {
    const pool = new RendererPool(2);
    const a = slot();
    pool.register("a", a);
    pool.acquire("a");
    expect(a.onAcquire).toHaveBeenCalledTimes(1);
    expect(a.onEvict).not.toHaveBeenCalled();
  });

  it("does not acquire for a registered key that never becomes visible", () => {
    const pool = new RendererPool(2);
    const a = slot();
    pool.register("a", a);
    expect(a.onAcquire).not.toHaveBeenCalled();
  });

  it("evicts a key's renderer when it is hidden (release)", () => {
    const pool = new RendererPool(2);
    const a = slot();
    pool.register("a", a);
    pool.acquire("a");
    pool.release("a");
    expect(a.onEvict).toHaveBeenCalledTimes(1);
  });

  it("keeps all visible keys active when under cap", () => {
    const pool = new RendererPool(16);
    const a = slot(), b = slot(), c = slot();
    pool.register("a", a); pool.register("b", b); pool.register("c", c);
    pool.acquire("a"); pool.acquire("b"); pool.acquire("c");
    expect(a.onAcquire).toHaveBeenCalledTimes(1);
    expect(b.onAcquire).toHaveBeenCalledTimes(1);
    expect(c.onAcquire).toHaveBeenCalledTimes(1);
    expect(a.onEvict).not.toHaveBeenCalled();
  });

  it("keeps only `cap` visible keys active, evicting least-recently-used", () => {
    const pool = new RendererPool(2);
    const a = slot(), b = slot(), c = slot();
    pool.register("a", a); pool.register("b", b); pool.register("c", c);
    pool.acquire("a"); pool.acquire("b"); pool.acquire("c");
    // MRU after acquiring a,b,c → [c,b,a]; cap 2 keeps c,b; a evicted.
    expect(a.onAcquire).toHaveBeenCalledTimes(1);
    expect(a.onEvict).toHaveBeenCalledTimes(1);
    expect(b.onEvict).not.toHaveBeenCalled();
    expect(c.onAcquire).toHaveBeenCalledTimes(1);
    expect(c.onEvict).not.toHaveBeenCalled();
  });

  it("promotes a waiting visible key when another is touched (focus)", () => {
    const pool = new RendererPool(2);
    const a = slot(), b = slot(), c = slot();
    pool.register("a", a); pool.register("b", b); pool.register("c", c);
    pool.acquire("a"); pool.acquire("b"); pool.acquire("c"); // active {c,b}, a waiting
    pool.touch("a"); // MRU [a,c,b], cap 2 → {a,c}; b evicted, a re-acquired
    expect(a.onAcquire).toHaveBeenCalledTimes(2);
    expect(b.onEvict).toHaveBeenCalledTimes(1);
  });

  it("promotes a waiting visible key when an active one is hidden", () => {
    const pool = new RendererPool(2);
    const a = slot(), b = slot(), c = slot();
    pool.register("a", a); pool.register("b", b); pool.register("c", c);
    pool.acquire("a"); pool.acquire("b"); pool.acquire("c"); // active {c,b}, a waiting
    pool.release("c"); // c hidden → evicted; a promoted into the freed slot
    expect(c.onEvict).toHaveBeenCalledTimes(1);
    expect(a.onAcquire).toHaveBeenCalledTimes(2);
  });

  it("re-acquires after a release", () => {
    const pool = new RendererPool(2);
    const a = slot();
    pool.register("a", a);
    pool.acquire("a");
    pool.release("a");
    pool.acquire("a");
    expect(a.onAcquire).toHaveBeenCalledTimes(2);
    expect(a.onEvict).toHaveBeenCalledTimes(1);
  });

  it("does not fire onEvict when an active key is unregistered (teardown)", () => {
    const pool = new RendererPool(2);
    const a = slot();
    pool.register("a", a);
    pool.acquire("a");
    pool.unregister("a");
    expect(a.onEvict).not.toHaveBeenCalled();
  });

  it("frees an unregistered key's slot for a waiting key", () => {
    const pool = new RendererPool(1);
    const a = slot(), b = slot();
    pool.register("a", a); pool.register("b", b);
    pool.acquire("a"); pool.acquire("b"); // cap 1 → active {b}, a waiting
    expect(a.onEvict).toHaveBeenCalledTimes(1); // a was acquired then evicted by b
    pool.unregister("b"); // b torn down → a should reclaim the slot
    expect(a.onAcquire).toHaveBeenCalledTimes(2);
    expect(b.onEvict).not.toHaveBeenCalled();
  });

  it("unregistering a waiting (visible but inactive) key fires no callback", () => {
    const pool = new RendererPool(1);
    const a = slot(), b = slot();
    pool.register("a", a); pool.register("b", b);
    pool.acquire("a"); pool.acquire("b"); // cap 1 → b active, a waiting
    a.onAcquire.mockClear(); a.onEvict.mockClear();
    pool.unregister("a"); // a was waiting — no acquire/evict should fire
    expect(a.onAcquire).not.toHaveBeenCalled();
    expect(a.onEvict).not.toHaveBeenCalled();
    expect(b.onEvict).not.toHaveBeenCalled();
  });

  it("does not throw when acquire is called before register", () => {
    const pool = new RendererPool(2);
    expect(() => pool.acquire("ghost")).not.toThrow();
  });

  it("release of a never-acquired key is a no-op", () => {
    const pool = new RendererPool(2);
    const a = slot();
    pool.register("a", a);
    pool.release("a");
    expect(a.onAcquire).not.toHaveBeenCalled();
    expect(a.onEvict).not.toHaveBeenCalled();
  });

  it("touch of a non-visible key does not activate it", () => {
    const pool = new RendererPool(2);
    const a = slot();
    pool.register("a", a);
    pool.touch("a"); // never made visible
    expect(a.onAcquire).not.toHaveBeenCalled();
  });

  it("is idempotent for repeated acquire of an already-active key", () => {
    const pool = new RendererPool(2);
    const a = slot();
    pool.register("a", a);
    pool.acquire("a");
    pool.acquire("a");
    expect(a.onAcquire).toHaveBeenCalledTimes(1);
  });
});
