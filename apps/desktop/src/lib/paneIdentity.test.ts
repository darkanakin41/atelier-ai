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
  it("returns null when neither a ticket key nor a live cwd is available", () => {
    expect(derivePaneIdentity(undefined, undefined)).toBeNull();
  });

  it("returns null when both inputs are empty strings", () => {
    expect(derivePaneIdentity("", "")).toBeNull();
  });

  it("prefers the linked ticket key over the live cwd", () => {
    const identity = derivePaneIdentity("PROJ-123", "/home/user/some-repo");
    expect(identity?.label).toBe("PROJ-123");
  });

  it("falls back to the repo/folder short name when no ticket key is present", () => {
    const identity = derivePaneIdentity(undefined, "/home/user/atelier-ai");
    expect(identity?.label).toBe("atelier-ai");
  });

  it("falls back to the live cwd when the ticket key is an empty string", () => {
    const identity = derivePaneIdentity("", "/home/user/atelier-ai");
    expect(identity?.label).toBe("atelier-ai");
  });

  it("returns null when the ticket key is absent and the live cwd is an empty string", () => {
    expect(derivePaneIdentity(undefined, "")).toBeNull();
  });

  it("is deterministic: same key always yields the same color", () => {
    const a = derivePaneIdentity("PROJ-123", undefined);
    const b = derivePaneIdentity("PROJ-123", undefined);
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
    for (const key of ["PROJ-1", "atelier-ai", "x", "another-repo-name", "TICKET-9999"]) {
      const identity = derivePaneIdentity(key, undefined);
      expect(identity).not.toBeNull();
      expect(palette).toContain(identity!.color);
    }
  });

  it("gives different labels a plausible chance of different colors (not all collapsed to one)", () => {
    const colors = new Set(
      ["PROJ-1", "atelier-ai", "my-repo", "TICKET-42", "other-project"].map(
        (key) => derivePaneIdentity(key, undefined)!.color,
      ),
    );
    expect(colors.size).toBeGreaterThan(1);
  });
});
