import { describe, it, expect, vi } from "vitest";
import { createShellActivityTracker } from "./shellActivityTracker";

describe("createShellActivityTracker", () => {
  it("captures the first observation as the baseline without reporting", () => {
    const onChange = vi.fn();
    const observe = createShellActivityTracker(onChange);
    observe([111]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not report present for pids already in the baseline", () => {
    const onChange = vi.fn();
    const observe = createShellActivityTracker(onChange);
    observe([111]); // baseline
    observe([111]); // still just baseline
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not report a beyond-baseline pid seen on only a single observation", () => {
    const onChange = vi.fn();
    const observe = createShellActivityTracker(onChange);
    observe([111]); // baseline
    observe([111, 222]); // transient — not yet confirmed
    observe([111]); // already gone
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reports present once the same beyond-baseline pid survives two consecutive observations", () => {
    const onChange = vi.fn();
    const observe = createShellActivityTracker(onChange);
    observe([111]); // baseline
    observe([111, 222]); // not yet confirmed
    expect(onChange).not.toHaveBeenCalled();
    observe([111, 222]); // confirmed
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("reports absent again once the confirmed extra pid exits", () => {
    const onChange = vi.fn();
    const observe = createShellActivityTracker(onChange);
    observe([111]);
    observe([111, 222]);
    observe([111, 222]); // present: true
    observe([111]); // 222 gone
    expect(onChange).toHaveBeenNthCalledWith(1, true);
    expect(onChange).toHaveBeenNthCalledWith(2, false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("does not re-report the same present/absent value", () => {
    const onChange = vi.fn();
    const observe = createShellActivityTracker(onChange);
    observe([111]);
    observe([111, 222]);
    observe([111, 222]);
    observe([111, 222]); // still present, no new call
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("an empty baseline still requires persistence before reporting present", () => {
    const onChange = vi.fn();
    const observe = createShellActivityTracker(onChange);
    observe([]); // baseline = {}
    observe([999]); // not yet confirmed
    expect(onChange).not.toHaveBeenCalled();
    observe([999]); // confirmed
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("independent trackers do not share state", () => {
    const onChangeA = vi.fn();
    const onChangeB = vi.fn();
    const observeA = createShellActivityTracker(onChangeA);
    const observeB = createShellActivityTracker(onChangeB);
    observeA([1]);
    observeB([]);
    observeA([1, 2]);
    observeA([1, 2]);
    observeB([9]);
    expect(onChangeA).toHaveBeenCalledWith(true);
    expect(onChangeB).not.toHaveBeenCalled();
  });
});
