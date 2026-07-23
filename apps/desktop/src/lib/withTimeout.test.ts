import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { withTimeout } from "./withTimeout";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("withTimeout", () => {
  it("resolves with the input's value when it settles before the timeout", async () => {
    const result = withTimeout(Promise.resolve("ok"), 1000);
    await vi.advanceTimersByTimeAsync(0);
    await expect(result).resolves.toBe("ok");
  });

  it("propagates a rejection from the input when it rejects before the timeout", async () => {
    const result = withTimeout(Promise.reject(new Error("boom")), 1000);
    await expect(result).rejects.toThrow("boom");
  });

  it("rejects once the deadline elapses if the input never settles", async () => {
    const never = new Promise<string>(() => {});
    const result = withTimeout(never, 1000);
    const assertion = expect(result).rejects.toThrow("timeout");
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
  });

  it("does not reject when the input settles just before the deadline", async () => {
    let resolve!: (v: string) => void;
    const p = new Promise<string>((r) => {
      resolve = r;
    });
    const result = withTimeout(p, 1000);
    await vi.advanceTimersByTimeAsync(999);
    resolve("just in time");
    await expect(result).resolves.toBe("just in time");
  });
});
