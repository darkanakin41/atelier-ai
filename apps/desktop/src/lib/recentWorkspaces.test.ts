import { describe, expect, it } from "vitest";
import { LIVE_WORKSPACE_LIMIT, touchRecentWorkspace } from "./recentWorkspaces";

describe("touchRecentWorkspace", () => {
  it("puts the active workspace first", () => {
    expect(touchRecentWorkspace([], "a")).toEqual(["a"]);
    expect(touchRecentWorkspace(["a"], "b")).toEqual(["b", "a"]);
  });

  it("moves a known workspace to the front without repeating it", () => {
    expect(touchRecentWorkspace(["c", "b", "a"], "a")).toEqual(["a", "c", "b"]);
  });

  it("drops the workspace that was active longest ago", () => {
    const full = Array.from({ length: LIVE_WORKSPACE_LIMIT }, (_, i) => `w${i}`);
    expect(touchRecentWorkspace(full, "new")).toEqual(["new", ...full.slice(0, -1)]);
  });

  it("returns the same list when nothing moves", () => {
    const recent = ["a", "b"];
    expect(touchRecentWorkspace(recent, "a")).toBe(recent);
  });
});
