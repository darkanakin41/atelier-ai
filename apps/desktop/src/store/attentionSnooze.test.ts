import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { attentionKey, isSnoozeActive, useAttentionSnooze } from "./attentionSnooze";

const MINUTE = 60_000;
const NOW = 1_700_000_000_000;

function snoozedUntil() {
  return useAttentionSnooze.getState().snoozedUntil;
}

function snoozedCapturedAt() {
  return useAttentionSnooze.getState().snoozedCapturedAt;
}

beforeEach(() => {
  useAttentionSnooze.setState({ snoozedUntil: {}, snoozedCapturedAt: {} });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("attentionKey", () => {
  it("composes workspace and session ids", () => {
    expect(attentionKey("ws-1", "s-1")).toBe("ws-1:s-1");
  });
});

describe("isSnoozeActive", () => {
  it("is active before the expiry", () => {
    expect(isSnoozeActive({ until: NOW + MINUTE, now: NOW })).toBe(true);
  });

  it("is inactive at and after the expiry", () => {
    expect(isSnoozeActive({ until: NOW, now: NOW })).toBe(false);
    expect(isSnoozeActive({ until: NOW - 1, now: NOW })).toBe(false);
  });

  it("is inactive without an expiry", () => {
    expect(isSnoozeActive({ now: NOW })).toBe(false);
  });

  it("is active when either side has no capturedAt", () => {
    expect(isSnoozeActive({ until: NOW + MINUTE, now: NOW, capturedAt: 1 })).toBe(true);
    expect(isSnoozeActive({ until: NOW + MINUTE, now: NOW, snoozedCapturedAt: 1 })).toBe(true);
  });

  it("is inactive once the prompt's capturedAt changes", () => {
    expect(
      isSnoozeActive({ until: NOW + MINUTE, now: NOW, snoozedCapturedAt: 1, capturedAt: 2 }),
    ).toBe(false);
    expect(
      isSnoozeActive({ until: NOW + MINUTE, now: NOW, snoozedCapturedAt: 2, capturedAt: 2 }),
    ).toBe(true);
  });
});

describe("useAttentionSnooze.snooze", () => {
  it("records an expiry of now + minutes", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW });
    expect(snoozedUntil()).toEqual({ "ws-1:s-1": NOW + 5 * MINUTE });
  });

  it("records the prompt it was set on", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW, capturedAt: 123 });
    expect(snoozedCapturedAt()).toEqual({ "ws-1:s-1": 123 });
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-1", NOW, 123)).toBe(true);
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-1", NOW, 456)).toBe(false);
  });

  it("drops a stale prompt key when re-snoozing without capturedAt", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW, capturedAt: 123 });
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW });
    expect(snoozedCapturedAt()).toEqual({});
  });

  it("overwrites an existing snooze", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW });
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 10, { now: NOW });
    expect(snoozedUntil()).toEqual({ "ws-1:s-1": NOW + 10 * MINUTE });
  });

  it("keeps separate entries per session", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW });
    useAttentionSnooze.getState().snooze("ws-2", "s-1", 15, { now: NOW });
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
      useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW, capturedAt: 123 });
      useAttentionSnooze.getState().snooze("ws-1", "s-1", minutes, { now: NOW });
      expect(snoozedUntil()).toEqual({});
      expect(snoozedCapturedAt()).toEqual({});
    },
  );

  it("is a no-op for invalid minutes on an unsnoozed session", () => {
    const before = snoozedUntil();
    useAttentionSnooze.getState().snooze("ws-1", "s-1", -5, { now: NOW });
    expect(snoozedUntil()).toBe(before);
  });
});

describe("useAttentionSnooze.isSnoozed", () => {
  it("is true before the expiry", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW });
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-1", NOW + MINUTE)).toBe(true);
  });

  it("is false exactly at the expiry boundary", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW });
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-1", NOW + 5 * MINUTE)).toBe(false);
  });

  it("is false after the expiry", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW });
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-1", NOW + 5 * MINUTE + 1)).toBe(false);
  });

  it("is false for an unknown session", () => {
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-9", NOW)).toBe(false);
  });

  it("is false when the prompt changed", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW, capturedAt: 1 });
    expect(useAttentionSnooze.getState().isSnoozed("ws-1", "s-1", NOW, 2)).toBe(false);
  });
});

describe("useAttentionSnooze.clear", () => {
  it("removes the matching entry only", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW, capturedAt: 1 });
    useAttentionSnooze.getState().snooze("ws-1", "s-2", 5, { now: NOW, capturedAt: 2 });
    useAttentionSnooze.getState().clear("ws-1", "s-1");
    expect(snoozedUntil()).toEqual({ "ws-1:s-2": NOW + 5 * MINUTE });
    expect(snoozedCapturedAt()).toEqual({ "ws-1:s-2": 2 });
  });

  it("is a no-op for an unknown session", () => {
    const before = snoozedUntil();
    useAttentionSnooze.getState().clear("ws-1", "s-9");
    expect(snoozedUntil()).toBe(before);
  });
});

describe("useAttentionSnooze.prune", () => {
  it("drops expired entries and keeps live ones", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW, capturedAt: 1 });
    useAttentionSnooze.getState().snooze("ws-1", "s-2", 30, { now: NOW, capturedAt: 2 });
    useAttentionSnooze.getState().prune(NOW + 5 * MINUTE);
    expect(snoozedUntil()).toEqual({ "ws-1:s-2": NOW + 30 * MINUTE });
    expect(snoozedCapturedAt()).toEqual({ "ws-1:s-2": 2 });
  });

  it("removes an entry exactly at its expiry boundary", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW });
    useAttentionSnooze.getState().prune(NOW + 5 * MINUTE);
    expect(snoozedUntil()).toEqual({});
  });

  it("leaves state untouched when nothing is expired", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 30, { now: NOW });
    const before = snoozedUntil();
    useAttentionSnooze.getState().prune(NOW + MINUTE);
    expect(snoozedUntil()).toBe(before);
  });

  it("defaults now to Date.now()", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW - 10 * MINUTE });
    useAttentionSnooze.getState().prune();
    expect(snoozedUntil()).toEqual({});
  });
});

describe("useAttentionSnooze.snoozedCount", () => {
  it("counts only unexpired entries", () => {
    useAttentionSnooze.getState().snooze("ws-1", "s-1", 5, { now: NOW });
    useAttentionSnooze.getState().snooze("ws-1", "s-2", 30, { now: NOW });
    useAttentionSnooze.getState().snooze("ws-1", "s-3", 1, { now: NOW });
    expect(useAttentionSnooze.getState().snoozedCount(NOW + 5 * MINUTE)).toBe(1);
  });

  it("is zero when nothing is snoozed", () => {
    expect(useAttentionSnooze.getState().snoozedCount(NOW)).toBe(0);
  });
});
