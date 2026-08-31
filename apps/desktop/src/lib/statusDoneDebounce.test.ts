import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  scheduleDone,
  cancelPendingDone,
  flushPendingDone,
  __resetDoneDebounce,
  DONE_DEBOUNCE_MS,
} from "@/lib/statusDoneDebounce";

describe("statusDoneDebounce", () => {
  beforeEach(() => {
    __resetDoneDebounce();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("commits after the debounce window elapses", () => {
    const commit = vi.fn();
    scheduleDone("a:0", commit);
    expect(commit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("does not commit before the debounce window elapses", () => {
    const commit = vi.fn();
    scheduleDone("a:0", commit);
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS - 1);
    expect(commit).not.toHaveBeenCalled();
  });

  it("cancelPendingDone prevents the scheduled commit", () => {
    const commit = vi.fn();
    scheduleDone("a:0", commit);
    cancelPendingDone("a:0");
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(commit).not.toHaveBeenCalled();
  });

  it("cancelPendingDone on a ptyId with no pending timer is a no-op", () => {
    expect(() => cancelPendingDone("never-scheduled")).not.toThrow();
  });

  it("scheduling again for the same ptyId replaces (restarts) the previous timer", () => {
    const first = vi.fn();
    const second = vi.fn();
    scheduleDone("a:0", first);
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS - 1);
    scheduleDone("a:0", second);
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS - 1);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("keeps two ptyIds' timers independent", () => {
    const a = vi.fn();
    const b = vi.fn();
    scheduleDone("a:0", a);
    scheduleDone("b:0", b);
    cancelPendingDone("a:0");
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("flushPendingDone commits immediately instead of waiting out the window", () => {
    const commit = vi.fn();
    scheduleDone("a:0", commit);
    flushPendingDone("a:0");
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("flushPendingDone on a key with no pending timer is a no-op", () => {
    const commit = vi.fn();
    expect(() => flushPendingDone("never-scheduled")).not.toThrow();
    expect(commit).not.toHaveBeenCalled();
  });

  it("flushPendingDone prevents the original timer from also firing (no double commit)", () => {
    const commit = vi.fn();
    scheduleDone("a:0", commit);
    flushPendingDone("a:0");
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("flushPendingDone only affects its own key", () => {
    const a = vi.fn();
    const b = vi.fn();
    scheduleDone("a:0", a);
    scheduleDone("b:0", b);
    flushPendingDone("a:0");
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });
});
