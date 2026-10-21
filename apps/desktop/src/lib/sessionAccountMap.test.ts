import { describe, it, expect } from "vitest";
import { sessionAccountMap } from "./sessionAccountMap";
import { makeLeaf } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

function layoutWith(claudeSessionId: string | undefined, accountId: string | undefined): WorkspaceLayout {
  return {
    root: makeLeaf({ sessionId: "s1", kind: "agent", status: "working", claudeSessionId, launchOptions: { accountId } }),
    activeSessionId: "s1",
  };
}

describe("sessionAccountMap", () => {
  it("maps claudeSessionId to accountId for a session that has both", () => {
    const map = sessionAccountMap([{ id: "ws-1" }], { "ws-1": layoutWith("cs-1", "acc-1") });
    expect(map).toEqual({ "cs-1": "acc-1" });
  });

  it("omits a session missing claudeSessionId", () => {
    const map = sessionAccountMap([{ id: "ws-1" }], { "ws-1": layoutWith(undefined, "acc-1") });
    expect(map).toEqual({});
  });

  it("omits a session missing accountId", () => {
    const map = sessionAccountMap([{ id: "ws-1" }], { "ws-1": layoutWith("cs-1", undefined) });
    expect(map).toEqual({});
  });

  it("merges across multiple workspaces", () => {
    const map = sessionAccountMap(
      [{ id: "ws-1" }, { id: "ws-2" }],
      { "ws-1": layoutWith("cs-1", "acc-1"), "ws-2": layoutWith("cs-2", "acc-2") },
    );
    expect(map).toEqual({ "cs-1": "acc-1", "cs-2": "acc-2" });
  });

  it("omits a session launched on the explicit host default", () => {
    const map = sessionAccountMap([{ id: "ws-1" }], { "ws-1": layoutWith("cs-1", "") });
    expect(map).toEqual({});
  });

  it("skips a workspace with no layout yet", () => {
    const map = sessionAccountMap([{ id: "ws-1" }], {});
    expect(map).toEqual({});
  });
});
