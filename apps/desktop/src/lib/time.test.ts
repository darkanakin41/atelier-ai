import { describe, it, expect, vi, afterEach } from "vitest";
import { formatRelativeTime } from "./time";

const NOW = 1_000_000_000_000;

afterEach(() => vi.restoreAllMocks());

function at(msAgo: number) {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  return NOW - msAgo;
}

describe("formatRelativeTime", () => {
  it("returns 'just now' for < 1 minute ago", () => {
    expect(formatRelativeTime(at(59_999))).toBe("just now");
  });

  it("returns 'just now' for 0ms ago", () => {
    expect(formatRelativeTime(at(0))).toBe("just now");
  });

  it("returns '1m ago' for exactly 1 minute", () => {
    expect(formatRelativeTime(at(60_000))).toBe("1m ago");
  });

  it("returns '59m ago' for 59 minutes", () => {
    expect(formatRelativeTime(at(59 * 60_000))).toBe("59m ago");
  });

  it("returns '1h ago' for exactly 1 hour", () => {
    expect(formatRelativeTime(at(60 * 60_000))).toBe("1h ago");
  });

  it("returns '23h ago' for 23 hours", () => {
    expect(formatRelativeTime(at(23 * 60 * 60_000))).toBe("23h ago");
  });

  it("returns '1d ago' for exactly 1 day", () => {
    expect(formatRelativeTime(at(24 * 60 * 60_000))).toBe("1d ago");
  });

  it("returns '7d ago' for 7 days", () => {
    expect(formatRelativeTime(at(7 * 24 * 60 * 60_000))).toBe("7d ago");
  });
});
