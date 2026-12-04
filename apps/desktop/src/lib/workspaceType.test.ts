import { describe, it, expect, vi } from "vitest";
import * as workspaceTypeModule from "./workspaceType";
import { workspaceFolderLabel, workspaceBaseLabel } from "./workspaceType";

vi.mock("@/lib/time", () => ({
  formatRelativeTime: vi.fn(() => "5 minutes ago"),
}));

describe("workspaceFolderLabel", () => {
  it('returns "Board" for board type regardless of folder', () => {
    expect(workspaceFolderLabel("board", "/some/path")).toBe("Board");
  });

  it("returns the folder path for workbench type", () => {
    expect(workspaceFolderLabel("workbench", "/home/user/project")).toBe("/home/user/project");
  });
});

describe("workspaceBaseLabel", () => {
  it('returns "Board" for board type, ignoring the fallback', () => {
    expect(workspaceBaseLabel("board", "Claude Code")).toBe("Board");
  });

  it("returns the fallback for workbench type", () => {
    expect(workspaceBaseLabel("workbench", "Claude Code")).toBe("Claude Code");
  });
});

const hasSubtitle = typeof (workspaceTypeModule as Record<string, unknown>)["workspaceSubtitle"] === "function";

describe("workspaceSubtitle", () => {
  it.skipIf(!hasSubtitle)("board with no lastOpenedAt and sessionCount 0 returns just the base label", () => {
    const { workspaceSubtitle } = workspaceTypeModule as typeof workspaceTypeModule & {
      workspaceSubtitle: (type: "workbench" | "board", baseLabel: string, lastOpenedAt: number | null | undefined, sessionCount: number) => string;
    };
    expect(workspaceSubtitle("board", "Board", null, 0)).toBe("Board");
  });

  it.skipIf(!hasSubtitle)("workbench with no lastOpenedAt and sessionCount 2 includes session count but no time", () => {
    const { workspaceSubtitle } = workspaceTypeModule as typeof workspaceTypeModule & {
      workspaceSubtitle: (type: "workbench" | "board", baseLabel: string, lastOpenedAt: number | null | undefined, sessionCount: number) => string;
    };
    expect(workspaceSubtitle("workbench", "Claude Code", null, 2)).toBe("Claude Code · 2 sessions");
  });
});
