import { describe, it, expect } from "vitest";
import { deriveWorktreePath } from "./worktreePath";

describe("deriveWorktreePath", () => {
  it("places the worktree next to the repo, named after the repo and branch", () => {
    expect(deriveWorktreePath("/home/me/atelier", "feature")).toBe("../atelier-feature");
  });

  it("folds slashes and other unsafe characters into dashes", () => {
    expect(deriveWorktreePath("/home/me/atelier", "feature/login page")).toBe("../atelier-feature-login-page");
  });

  it("trims leading dots/dashes and trailing dashes from the slug", () => {
    expect(deriveWorktreePath("/repo", "  -.fix/  ")).toBe("../repo-fix");
  });

  it("handles a Windows-style folder", () => {
    expect(deriveWorktreePath("C:\\code\\atelier\\", "fix")).toBe("../atelier-fix");
  });

  it("returns an empty path when the branch has nothing usable", () => {
    expect(deriveWorktreePath("/repo", "")).toBe("");
    expect(deriveWorktreePath("/repo", "///")).toBe("");
  });
});
