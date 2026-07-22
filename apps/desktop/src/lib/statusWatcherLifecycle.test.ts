import { describe, it, expect } from "vitest";
import { shouldStartStatusWatcher, shouldStopStatusWatcher } from "@/lib/statusWatcherLifecycle";

describe("shouldStartStatusWatcher", () => {
  it("starts on a genuine fresh spawn under deterministic status", () => {
    expect(shouldStartStatusWatcher(true, false)).toBe(true);
  });

  it("does not re-start on a reattach, even under deterministic status", () => {
    expect(shouldStartStatusWatcher(true, true)).toBe(false);
  });

  it("never starts when the session isn't using deterministic status", () => {
    expect(shouldStartStatusWatcher(false, false)).toBe(false);
    expect(shouldStartStatusWatcher(false, true)).toBe(false);
  });
});

describe("shouldStopStatusWatcher", () => {
  it("stops once the session is genuinely gone under deterministic status", () => {
    expect(shouldStopStatusWatcher(true, false)).toBe(true);
  });

  it("does not stop while the session is merely backgrounded (still mounted elsewhere)", () => {
    expect(shouldStopStatusWatcher(true, true)).toBe(false);
  });

  it("never stops when the session wasn't using deterministic status", () => {
    expect(shouldStopStatusWatcher(false, false)).toBe(false);
    expect(shouldStopStatusWatcher(false, true)).toBe(false);
  });
});
