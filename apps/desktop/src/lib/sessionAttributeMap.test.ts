import { describe, it, expect } from "vitest";
import { sessionAttributeMap } from "./sessionAttributeMap";
import { makeLeaf } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

function layoutWith(claudeSessionId: string | undefined, accountId?: string): WorkspaceLayout {
  return {
    root: makeLeaf({ sessionId: "s1", kind: "agent", status: "working", claudeSessionId, accountId }),
    activeSessionId: "s1",
  };
}

describe("sessionAttributeMap", () => {
  it("skips a leaf when resolve returns undefined", () => {
    const map = sessionAttributeMap(
      [{ id: "ws-1" }],
      { "ws-1": layoutWith("cs-1") },
      (session) => session.accountId,
    );
    expect(map).toEqual({});
  });

  it("keeps a leaf when resolve returns a value", () => {
    const map = sessionAttributeMap(
      [{ id: "ws-1" }],
      { "ws-1": layoutWith("cs-1", "acc-1") },
      (session) => session.accountId,
    );
    expect(map).toEqual({ "cs-1": "acc-1" });
  });
});
