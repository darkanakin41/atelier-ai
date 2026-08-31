import { describe, it, expect } from "vitest";
import { remoteStatusFilePath, remoteRootPidFilePath } from "./statusFile";

describe("remoteStatusFilePath", () => {
  it("derives a colon-free path under $HOME/.atelier from the ptyId", () => {
    expect(remoteStatusFilePath("abc-123:0")).toBe("$HOME/.atelier/status/abc-123_0.jsonl");
  });
  it("is deterministic for the same ptyId", () => {
    expect(remoteStatusFilePath("x:2")).toBe(remoteStatusFilePath("x:2"));
  });
});

describe("remoteRootPidFilePath", () => {
  it("derives a colon-free path under $HOME/.atelier from the ptyId", () => {
    expect(remoteRootPidFilePath("abc-123:0")).toBe("$HOME/.atelier/pid/abc-123_0.pid");
  });
  it("is deterministic for the same ptyId", () => {
    expect(remoteRootPidFilePath("x:2")).toBe(remoteRootPidFilePath("x:2"));
  });
  it("does not collide with remoteStatusFilePath for the same ptyId", () => {
    expect(remoteRootPidFilePath("x:2")).not.toBe(remoteStatusFilePath("x:2"));
  });
});
