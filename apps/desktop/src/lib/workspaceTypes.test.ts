import { describe, it, expect } from "vitest";
import { ptyIdFor } from "./workspaceTypes";

describe("ptyIdFor", () => {
  it("combines sessionId and epoch with a colon", () => {
    expect(ptyIdFor({ sessionId: "s1", epoch: 3 })).toBe("s1:3");
  });

  it("defaults epoch to 0 when undefined", () => {
    expect(ptyIdFor({ sessionId: "s1", epoch: undefined })).toBe("s1:0");
  });

  it("defaults epoch to 0 when absent entirely", () => {
    expect(ptyIdFor({ sessionId: "s1" })).toBe("s1:0");
  });

  it("changes when epoch is bumped (a reset), so it never collides with the pre-reset id", () => {
    const before = ptyIdFor({ sessionId: "s1", epoch: 0 });
    const after = ptyIdFor({ sessionId: "s1", epoch: 1 });
    expect(before).not.toBe(after);
  });
});
