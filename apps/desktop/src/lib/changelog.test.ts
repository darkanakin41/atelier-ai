import { describe, it, expect } from "vitest";
import { CHANGELOG_ENTRIES } from "./changelog";

describe("CHANGELOG_ENTRIES", () => {
  // The real CHANGELOG.md has 200+ entries — this asserts the build-time
  // slice (vite-plugin-changelog.ts) actually ran rather than shipping the
  // full history (#395).
  it("is sliced to at most 10 entries, not the full changelog history", () => {
    expect(CHANGELOG_ENTRIES.length).toBeGreaterThan(0);
    expect(CHANGELOG_ENTRIES.length).toBeLessThanOrEqual(10);
  });

  it("is ordered newest first, matching CHANGELOG.md's own order", () => {
    for (let i = 1; i < CHANGELOG_ENTRIES.length; i++) {
      expect(CHANGELOG_ENTRIES[i - 1].date >= CHANGELOG_ENTRIES[i].date).toBe(true);
    }
  });
});
