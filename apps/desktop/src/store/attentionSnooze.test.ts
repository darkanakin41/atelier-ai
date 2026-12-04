import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { attentionKey, useAttentionSnooze } from "./attentionSnooze";

const MINUTE = 60_000;
const NOW = 1_700_000_000_000;

function snoozedUntil() {
  return useAttentionSnooze.getState().snoozedUntil;
}

beforeEach(() => {
  useAttentionSnooze.setState({ snoozedUntil: {} });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("attentionKey", () => {
  it("composes workspace and session ids", () => {
    expect(attentionKey("ws-1", "s-1")).toBe("ws-1:s-1");
  });
});

describe("useAttentionSnooze.snooze", () => {
  it("records an expiry of now + minutes", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
    expect(snoozedUntil()).toEqual({ "ws-1:s-1": NOW + 5 * MINUTE });
  });

  it("overwrites an existing snooze", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 10, NOW);
    expect(snoozedUntil()).toEqual({ "ws-1:s-1": NOW + 10 * MINUTE });
  });

  it("keeps separate entries per session", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
    useAttentionSnooze.getState().snooze("ws-2", "s-1", 15, NOW);
    expect(snoozedUntil()).toEqual({
      "ws-1:s-1": NOW + 5 * MINUTE,
      "ws-2:s-1": NOW + 15 * MINUTE,
    });
  });

  it("defaults now to Date.now()", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5);
    expect(snoozedUntil()).toEqual({ "ws-1:s-1": NOW + 5 * MINUTE });
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "clears instead of creating an entry for invalid minutes (%s)",
    (minutes) => {
      useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
      useAttentionSnooze.getState().snooze("ws-1", "s-1", minutes, NOW);
      expect(snoozedUntil()).toEqual({});
    },
  );

  it("is a no-op for invalid minutes on an unsnoozed session", () => {
    const before = snoozedUntil();
    useAttentionSnooze.getState().snooze("ws-1", "s-1", -5, NOW);
    expect(snoozedUntil()).toBe(before);
  });
});

describe("useAttentionSnooze.isSnoozed", () => {
  it("is true before the expiry", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-1", NOW + MINUTE)).toBe(true);
  });

  it("is false exactly at the expiry boundary", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-1", NOW + 5 * MINUTE)).toBe(false);
  });

  it("is false after the expiry", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-1", NOW + 5 * MINUTE + 1)).toBe(false);
  });

  it("is false for an unknown session", () => {
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-9", NOW)).toBe(false);
  });
});

describe("useAttentionSnooze.clear", () => {
  it("removes the matching entry only", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
    useAttentionSnooze.getState().snooze("ws-1", "s-2", 5, NOW);
    useAttentionSnooze.getState().clear("ws-1", "s-1");
    expect(snoozedUntil()).toEqual({ "ws-1:s-2": NOW + 5 * MINUTE });
  });

  it("is a no-op for an unknown session", () => {
    const before = snoozedUntil();
    useAttentionSnooze.getState().clear("ws-1", "s-9");
    expect(snoozedUntil()).toBe(before);
  });
});

describe("useAttentionSnooze.prune", () => {
  it("drops expired entries and keeps live ones", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
    useAttentionSnooze.getState().snooze("ws-1", "s-2", 30, NOW);
    useAttentionSnooze.getState().prune(NOW + 5 * MINUTE);
    expect(snoozedUntil()).toEqual({ "ws-1:s-2": NOW + 30 * MINUTE });
  });

  it("removes an entry exactly at its expiry boundary", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
    useAttentionSnooze.getState().prune(NOW + 5 * MINUTE);
    expect(snoozedUntil()).toEqual({});
  });

  it("leaves state untouched when nothing is expired", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 30, NOW);
    const before = snoozedUntil();
    useAttentionSnooze.getState().prune(NOW + MINUTE);
    expect(snoozedUntil()).toBe(before);
  });

  it("defaults now to Date.now()", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW - 10 * MINUTE);
    useAttentionSnooze.getState().prune();
    expect(snoozedUntil()).toEqual({});
  });
});

describe("useAttentionSnooze.snoozedCount", () => {
  it("counts only unexpired entries", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, NOW);
    useAttentionSnooze.getState().snooze("ws-1", "s-2", 30, NOW);
    useAttentionSnooze.getState().snooze("ws-1", "s-3", 1, NOW);
    expect(useAttentionSnooze.getState().snoozedCount(NOW + 5 * MINUTE)).toBe(1);
  });

  it("is zero when nothing is snoozed", () => {
    expect(useAttentionSnooze.getState().snoozedCount(NOW)).toBe(0);
  });
});
