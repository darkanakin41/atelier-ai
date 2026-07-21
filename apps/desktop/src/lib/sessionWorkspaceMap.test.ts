import { describe, it, expect } from "vitest";
import { sessionWorkspaceMap } from "./sessionWorkspaceMap";
import { makeLeaf } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

function layoutWith(claudeSessionId: string | undefined): WorkspaceLayout {
  return {
    root: makeLeaf({ sessionId: "s1", kind: "agent", status: "working", claudeSessionId }),
    activeSessionId: "s1",
  };
}

describe("sessionWorkspaceMap", () => {
  it("maps claudeSessionId to the workspace name for a session that has one", () => {
    const map = sessionWorkspaceMap([{ id: "ws-1", name: "Frontend" }], { "ws-1": layoutWith("cs-1") });
    expect(map).toEqual({ "cs-1": "Frontend" });
  });

  it("omits a session missing claudeSessionId", () => {
    const map = sessionWorkspaceMap([{ id: "ws-1", name: "Frontend" }], { "ws-1": layoutWith(undefined) });
    expect(map).toEqual({});
  });

  it("merges across multiple workspaces without colliding", () => {
    const map = sessionWorkspaceMap(
      [
        { id: "ws-1", name: "Frontend" },
        { id: "ws-2", name: "Backend" },
      ],
      { "ws-1": layoutWith("cs-1"), "ws-2": layoutWith("cs-2") },
    );
    expect(map).toEqual({ "cs-1": "Frontend", "cs-2": "Backend" });
  });

  it("skips a workspace with no layout yet", () => {
    const map = sessionWorkspaceMap([{ id: "ws-1", name: "Frontend" }], {});
    expect(map).toEqual({});
  });
});
