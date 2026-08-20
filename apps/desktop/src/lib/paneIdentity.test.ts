import { describe, it, expect } from "vitest";
import { derivePaneIdentity, shortRepoName } from "./paneIdentity";

describe("shortRepoName", () => {
  it("returns the last path segment for a posix path", () => {
    expect(shortRepoName("/home/user/atelier-ai")).toBe("atelier-ai");
  });

  it("returns the last path segment for a windows path", () => {
    expect(shortRepoName("C:\\Users\\foo\\my-project")).toBe("my-project");
  });

  it("strips a trailing slash before taking the last segment", () => {
    expect(shortRepoName("/home/user/atelier-ai/")).toBe("atelier-ai");
  });

  it("strips a trailing backslash before taking the last segment", () => {
    expect(shortRepoName("C:\\Users\\foo\\my-project\\")).toBe("my-project");
  });

  it("falls back to the original string when there is no meaningful last segment", () => {
    expect(shortRepoName("/")).toBe("/");
  });

  it("returns the drive letter when the path is just a windows drive root", () => {
    expect(shortRepoName("C:\\")).toBe("C:");
  });
});

describe("derivePaneIdentity", () => {
  it("returns null when no live cwd is available", () => {
    expect(derivePaneIdentity(undefined)).toBeNull();
  });

  it("returns null when the live cwd is an empty string", () => {
    expect(derivePaneIdentity("")).toBeNull();
  });

  it("uses the repo/folder short name as the label", () => {
    const identity = derivePaneIdentity("/home/user/atelier-ai");
    expect(identity?.label).toBe("atelier-ai");
  });

  it("is deterministic: same cwd always yields the same color", () => {
    const a = derivePaneIdentity("/home/user/atelier-ai");
    const b = derivePaneIdentity("/home/user/atelier-ai");
    expect(a).toEqual(b);
  });

  it("always picks a color from the fixed palette", () => {
    const palette = [
      "oklch(0.70 0.15 45)",
      "oklch(0.75 0.15 95)",
      "oklch(0.68 0.18 280)",
      "oklch(0.68 0.20 320)",
      "oklch(0.65 0.18 255)",
    ];
    for (const cwd of ["/home/proj-1", "/home/atelier-ai", "/x", "/home/another-repo-name", "/home/ticket-9999"]) {
      const identity = derivePaneIdentity(cwd);
      expect(identity).not.toBeNull();
      expect(palette).toContain(identity!.color);
    }
  });

  it("gives different labels a plausible chance of different colors (not all collapsed to one)", () => {
    const colors = new Set(
      ["/home/proj-1", "/home/atelier-ai", "/home/my-repo", "/home/ticket-42", "/home/other-project"].map(
        (cwd) => derivePaneIdentity(cwd)!.color,
      ),
    );
    expect(colors.size).toBeGreaterThan(1);
  });
});
