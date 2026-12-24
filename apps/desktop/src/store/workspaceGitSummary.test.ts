import { beforeEach, describe, expect, it } from "vitest";
import { summarizeFileDiff, useWorkspaceGitSummary } from "./workspaceGitSummary";
import type { FileDiff } from "@/lib/gitDiff";

function file(path: string, added: number, removed: number): FileDiff {
  return {
    path,
    status: "M",
    staged: false,
    hunks: [
      {
        header: "@@ -1 +1 @@",
        lines: [
          ...Array.from({ length: added }, () => ({ origin: "+", content: "x" })),
          ...Array.from({ length: removed }, () => ({ origin: "-", content: "x" })),
        ],
      },
    ],
  } as FileDiff;
}

beforeEach(() => {
  useWorkspaceGitSummary.setState({ byWorkspace: {} });
});

describe("summarizeFileDiff", () => {
  it("counts files and line totals", () => {
    expect(summarizeFileDiff([file("a", 3, 1), file("b", 2, 4)])).toMatchObject({
      files: 2,
      added: 5,
      removed: 5,
      entries: [
        { path: "a", status: "M", added: 3, removed: 1 },
        { path: "b", status: "M", added: 2, removed: 4 },
      ],
    });
  });

  it("returns zeroes for an empty list", () => {
    expect(summarizeFileDiff([])).toEqual({ files: 0, added: 0, removed: 0, entries: [] });
  });
});

describe("useWorkspaceGitSummary", () => {
  it("stores and clears a summary per workspace", () => {
    useWorkspaceGitSummary.getState().setSummary("ws1", [file("a", 2, 1)]);
    expect(useWorkspaceGitSummary.getState().byWorkspace.ws1).toMatchObject({ files: 1, added: 2, removed: 1 });
    useWorkspaceGitSummary.getState().clear("ws1");
    expect(useWorkspaceGitSummary.getState().byWorkspace.ws1).toBeUndefined();
  });

  it("keeps the same state object when the summary is unchanged", () => {
    useWorkspaceGitSummary.getState().setSummary("ws1", [file("a", 2, 1)]);
    const before = useWorkspaceGitSummary.getState().byWorkspace;
    useWorkspaceGitSummary.getState().setSummary("ws1", [file("a", 2, 1)]);
    expect(useWorkspaceGitSummary.getState().byWorkspace).toBe(before);
  });

  it("replaces the summary when only the count of a large file becomes exact", () => {
    const large = { ...file("a", 2, 0), truncatedFrom: 2, truncatedFromAtLeast: true };
    useWorkspaceGitSummary.getState().setSummary("ws1", [large]);
    expect(useWorkspaceGitSummary.getState().byWorkspace.ws1.atLeast).toBe(true);
    useWorkspaceGitSummary.getState().setSummary("ws1", [{ ...large, truncatedFromAtLeast: false }]);
    expect(useWorkspaceGitSummary.getState().byWorkspace.ws1.atLeast).toBeUndefined();
  });
});
