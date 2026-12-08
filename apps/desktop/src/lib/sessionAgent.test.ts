import { describe, it, expect } from "vitest";
import { sessionAgentId } from "./sessionAgent";

describe("sessionAgentId", () => {
  it("returns the pane's own agent when it has one", () => {
    expect(sessionAgentId({ agentId: "opencode" }, "claude")).toBe("opencode");
  });

  it("falls back to the workspace default agent when the pane has none", () => {
    expect(sessionAgentId({}, "codex")).toBe("codex");
  });
});
