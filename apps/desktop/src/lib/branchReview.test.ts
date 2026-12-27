import { expect, it } from "vitest";
import type { BranchBase } from "./branchBase";
import { hasCommittedWork, isUncommitted } from "./branchReview";

const file = (path: string, status = "M") => ({ path, status, staged: false, hunks: [] });
const base: BranchBase = { branch: "feat/a", base: "origin/main", commit: "a".repeat(40), commits: 2 };

it("goes by the status, and by an untracked row that the status has no entry for", () => {
  const uncommitted = new Set(["web/a.ts"]);
  expect(isUncommitted(file("web/a.ts"), uncommitted)).toBe(true);
  expect(isUncommitted(file("web/b.ts"), uncommitted)).toBe(false);
  expect(isUncommitted(file("web/new.ts", "?"), uncommitted)).toBe(true);
  expect(isUncommitted(file("web/a.ts"), null)).toBe(false);
});

it("finds committed work only since a shared commit", () => {
  expect(hasCommittedWork(base)).toBe(true);
  expect(hasCommittedWork({ ...base, commits: 0 })).toBe(false);
  expect(hasCommittedWork({ ...base, commit: null })).toBe(false);
  expect(hasCommittedWork(null)).toBe(false);
});
