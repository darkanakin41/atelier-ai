import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { readGitDiff, readRemoteGitDiff } from "./gitDiff";

describe("gitDiff", () => {
  it("readGitDiff invokes read_git_diff with the folder", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readGitDiff("/repo");
    expect(mocks.invoke).toHaveBeenCalledWith("read_git_diff", { folder: "/repo" });
  });

  it("readRemoteGitDiff invokes read_remote_git_diff with host and folder", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readRemoteGitDiff("box1", "/repo");
    expect(mocks.invoke).toHaveBeenCalledWith("read_remote_git_diff", { host: "box1", folder: "/repo" });
  });

  it("resolves the FileDiff[] the invoke call returns", async () => {
    const files = [{ path: "a.txt", status: "M", hunks: [] }];
    mocks.invoke.mockResolvedValue(files);
    const result = await readGitDiff("/repo");
    expect(result).toEqual(files);
  });
});
