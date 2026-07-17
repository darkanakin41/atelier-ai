import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createSearchTextBuffer } from "./searchTextBuffer.js";

// Drains the microtask queue several times over — used instead of a fixed
// await-count so these tests aren't fragile to exactly how many .then()/.catch()
// hops the implementation happens to chain internally.
async function flushMicrotasks(times = 10): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

describe("createSearchTextBuffer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not call flushFn before the interval elapses", () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    buf.append("hello");

    expect(flushFn).not.toHaveBeenCalled();
  });

  it("calls flushFn with the accumulated text once the interval elapses", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    buf.append("hello ");
    buf.append("world");
    await vi.advanceTimersByTimeAsync(1000);

    expect(flushFn).toHaveBeenCalledTimes(1);
    expect(flushFn).toHaveBeenCalledWith("hello world");
  });

  it("flushes immediately once the size threshold is crossed, without waiting for the timer", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 60_000, flushThresholdBytes: 5 });

    buf.append("abcdef");
    await vi.advanceTimersByTimeAsync(0);

    expect(flushFn).toHaveBeenCalledTimes(1);
    expect(flushFn).toHaveBeenCalledWith("abcdef");
  });

  it("starts a fresh buffer after a flush", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    buf.append("first");
    await vi.advanceTimersByTimeAsync(1000);
    buf.append("second");
    await vi.advanceTimersByTimeAsync(1000);

    expect(flushFn).toHaveBeenCalledTimes(2);
    expect(flushFn).toHaveBeenNthCalledWith(1, "first");
    expect(flushFn).toHaveBeenNthCalledWith(2, "second");
  });

  it("manual flush() sends the buffered text immediately and clears the pending timer", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    buf.append("pending");
    await buf.flush();

    expect(flushFn).toHaveBeenCalledTimes(1);
    expect(flushFn).toHaveBeenCalledWith("pending");

    // The interval timer that was scheduled by append() must not fire a second flush.
    await vi.advanceTimersByTimeAsync(1000);
    expect(flushFn).toHaveBeenCalledTimes(1);
  });

  it("manual flush() with an empty buffer does not call flushFn", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    await buf.flush();

    expect(flushFn).not.toHaveBeenCalled();
  });

  it("append() with an empty string is a no-op", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    buf.append("");
    await vi.advanceTimersByTimeAsync(1000);

    expect(flushFn).not.toHaveBeenCalled();
  });

  it("serializes overlapping flushes so flushFn is never called concurrently, and calls happen in order", async () => {
    const callOrder: string[] = [];
    let resolveFirst!: () => void;
    const firstGate = new Promise<void>((r) => { resolveFirst = r; });
    const flushFn = vi.fn().mockImplementation(async (text: string) => {
      callOrder.push(`start:${text}`);
      if (text === "first") await firstGate;
      callOrder.push(`end:${text}`);
    });
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 60_000, flushThresholdBytes: 5 });

    buf.append("first"); // crosses threshold, flush() runs synchronously from append()
    await flushMicrotasks();

    buf.append("second"); // crosses threshold again while "first" is still in flight
    await flushMicrotasks();
    expect(callOrder).toEqual(["start:first"]); // "second" must not have started yet

    resolveFirst();
    await flushMicrotasks();

    expect(callOrder).toEqual(["start:first", "end:first", "start:second", "end:second"]);
  });

  it("does not permanently block future flushes after a flushFn rejection", async () => {
    const calls: string[] = [];
    const flushFn = vi.fn().mockImplementation(async (text: string) => {
      calls.push(text);
      if (text === "a") throw new Error("boom");
    });
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 60_000, flushThresholdBytes: 1 });

    buf.append("a"); // crosses threshold, flushFn("a") rejects
    await flushMicrotasks();
    buf.append("b");
    await flushMicrotasks();
    buf.append("c");
    await flushMicrotasks();

    expect(calls).toEqual(["a", "b", "c"]);
  });

  it("still surfaces a rejection to the caller of that specific flush() call", async () => {
    const flushFn = vi.fn().mockImplementation(async (text: string) => {
      if (text === "bad") throw new Error("boom");
    });
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 60_000, flushThresholdBytes: 1000 });

    buf.append("bad"); // below threshold — does not auto-flush
    await expect(buf.flush()).rejects.toThrow("boom");

    buf.append("good");
    await expect(buf.flush()).resolves.toBeUndefined();
  });
});
