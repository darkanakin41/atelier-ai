import { describe, it, expect } from "vitest";
import { remoteStatusFilePath } from "./statusFile";

describe("remoteStatusFilePath", () => {
  it("derives a colon-free path under $HOME/.atelier from the ptyId", () => {
    expect(remoteStatusFilePath("abc-123:0")).toBe("$HOME/.atelier/status/abc-123_0.jsonl");
  });
  it("is deterministic for the same ptyId", () => {
    expect(remoteStatusFilePath("x:2")).toBe(remoteStatusFilePath("x:2"));
  });
});
