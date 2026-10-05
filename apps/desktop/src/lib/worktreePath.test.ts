import { describe, it, expect } from "vitest";
import { deriveWorktreePath, isSameFolderPath } from "./worktreePath";

describe("deriveWorktreePath", () => {
  it("places the worktree next to the repo, named after the repo and branch", () => {
    expect(deriveWorktreePath("/home/me/atelier", "feature")).toBe("../atelier-feature");
  });

  it("folds slashes and other unsafe characters into dashes", () => {
    expect(deriveWorktreePath("/home/me/atelier", "feature/login page")).toBe("../atelier-feature-login-page");
  });

  it("trims leading and trailing dots/dashes from the slug", () => {
    expect(deriveWorktreePath("/repo", "  -.fix/  ")).toBe("../repo-fix");
    expect(deriveWorktreePath("/repo", "release.")).toBe("../repo-release");
    expect(deriveWorktreePath("/repo", "v1.2-.")).toBe("../repo-v1.2");
  });

  it("handles a Windows-style folder", () => {
    expect(deriveWorktreePath("C:\\code\\atelier\\", "fix")).toBe("../atelier-fix");
  });

  it("returns an empty path when the branch has nothing usable", () => {
    expect(deriveWorktreePath("/repo", "")).toBe("");
    expect(deriveWorktreePath("/repo", "///")).toBe("");
  });
});

describe("isSameFolderPath", () => {
  it("matches identical paths", () => {
    expect(isSameFolderPath("/repo-wt", "/repo-wt")).toBe(true);
  });

  it("ignores separator style, a trailing slash and Windows drive-letter case", () => {
    expect(isSameFolderPath("C:\\code\\repo-wt\\", "c:/code/repo-wt")).toBe(true);
    expect(isSameFolderPath("/repo-wt/", "/repo-wt")).toBe(true);
  });

  it("keeps POSIX paths case-sensitive and tells different folders apart", () => {
    expect(isSameFolderPath("/Repo-wt", "/repo-wt")).toBe(false);
    expect(isSameFolderPath("/repo-wt", "/repo-wt-2")).toBe(false);
  });
});
