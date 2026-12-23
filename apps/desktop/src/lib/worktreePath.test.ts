import { describe, it, expect } from "vitest";
import { deriveWorktreePath, isFolderWithin, isSameFolderPath, repoRootOf, resolveWorktreePath, worktreePathError } from "./worktreePath";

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

describe("isFolderWithin", () => {
  it("accepts the folder itself and anything under it, whatever the separator style", () => {
    expect(isFolderWithin("/repo/", "/repo")).toBe(true);
    expect(isFolderWithin("C:\\Code\\repo\\web", "c:/code/repo")).toBe(true);
    expect(isFolderWithin("/repo", "/")).toBe(true);
  });

  it("refuses a parent and a sibling sharing the name's start", () => {
    expect(isFolderWithin("/", "/repo")).toBe(false);
    expect(isFolderWithin("/repo-2", "/repo")).toBe(false);
  });
});

describe("resolveWorktreePath", () => {
  it("resolves a sibling path against a POSIX folder", () => {
    expect(resolveWorktreePath("/home/me/atelier", "../atelier-fix")).toBe("/home/me/atelier-fix");
  });

  it("keeps the folder's backslashes and ignores a trailing separator", () => {
    expect(resolveWorktreePath("C:\\code\\atelier\\", "../atelier-fix")).toBe("C:\\code\\atelier-fix");
  });

  it("resolves against a ~-relative remote folder", () => {
    expect(resolveWorktreePath("~/projects/api", "../api-fix")).toBe("~/projects/api-fix");
  });

  it("descends into nested and dot segments", () => {
    expect(resolveWorktreePath("/repo", "./wt/./fix")).toBe("/repo/wt/fix");
  });

  it("never climbs above the root", () => {
    expect(resolveWorktreePath("/repo", "../../../x")).toBe("/x");
  });

  it("never climbs above a drive or UNC share", () => {
    expect(resolveWorktreePath("C:\\repo", "..\\..\\x")).toBe("C:\\x");
    expect(resolveWorktreePath("\\\\server\\share\\repo", "..\\..\\..\\x")).toBe("\\\\server\\share\\x");
  });

  it("treats ~user as relative, only ~ and ~/… as absolute", () => {
    expect(resolveWorktreePath("/repo", "~")).toBe("~");
    expect(resolveWorktreePath("/repo", "~bob/x")).toBe("/repo/~bob/x");
  });

  it("keeps absolute paths as typed", () => {
    expect(resolveWorktreePath("/repo", "/tmp/wt")).toBe("/tmp/wt");
    expect(resolveWorktreePath("/repo", "~/wt")).toBe("~/wt");
    expect(resolveWorktreePath("C:\\repo", "D:\\wt")).toBe("D:\\wt");
    expect(resolveWorktreePath("C:\\repo", "\\\\server\\wt")).toBe("\\\\server\\wt");
  });
});

describe("worktreePathError", () => {
  it("accepts paths without a leading ~ anywhere", () => {
    expect(worktreePathError("../repo-x")).toBeNull();
    expect(worktreePathError("/abs/x", "box")).toBeNull();
  });

  it("refuses a ~ path on this machine", () => {
    expect(worktreePathError("~/x")).toBe("A ~ path only works on a remote host");
  });

  it("accepts ~ and ~/… on a remote host but refuses ~user", () => {
    expect(worktreePathError("~", "box")).toBeNull();
    expect(worktreePathError("~/x", "box")).toBeNull();
    expect(worktreePathError("~bob/x", "box")).toBe("Only ~ or ~/… is supported");
  });

  it("refuses a backslash home path on a remote host, which ssh wouldn't expand", () => {
    expect(worktreePathError("~\\x", "box")).toBe("Only ~ or ~/… is supported");
  });
});

describe("repoRootOf", () => {
  it("is the folder itself at the repo root", () => {
    expect(repoRootOf("/repo", "")).toBe("/repo");
  });

  it("strips the prefix of a subfolder workspace", () => {
    expect(repoRootOf("/repo/apps/web", "apps/web/")).toBe("/repo");
    expect(repoRootOf("~/src/repo/apps/web/", "apps/web/")).toBe("~/src/repo");
    expect(repoRootOf("C:\\repo\\apps\\desktop", "apps/desktop/")).toBe("C:\\repo");
  });

  it("derives and resolves a subfolder's worktree as a sibling of the repo root", () => {
    const root = repoRootOf("/repo/apps/web", "apps/web/");
    expect(resolveWorktreePath(root, deriveWorktreePath(root, "feat"))).toBe("/repo-feat");
  });
});
