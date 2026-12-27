import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { readBranchBase, setBranchBase } from "./branchBase";

describe("readBranchBase", () => {
  it("reads a local folder", async () => {
    await readBranchBase("/repo");
    expect(mocks.invoke).toHaveBeenCalledWith("read_branch_base", { folder: "/repo" });
  });

  it("reads a remote folder on its host", async () => {
    await readBranchBase("/repo", "dev.example.com");
    expect(mocks.invoke).toHaveBeenCalledWith("read_remote_branch_base", { folder: "/repo", host: "dev.example.com" });
  });
});

describe("setBranchBase", () => {
  it("saves the base of a local branch", async () => {
    await setBranchBase("/repo", "feat/a", "origin/main");
    expect(mocks.invoke).toHaveBeenCalledWith("set_branch_base", { folder: "/repo", branch: "feat/a", base: "origin/main" });
  });

  it("saves the base of a remote branch on its host", async () => {
    await setBranchBase("/repo", "feat/a", "origin/main", "dev.example.com");
    expect(mocks.invoke).toHaveBeenCalledWith("set_remote_branch_base", {
      folder: "/repo",
      branch: "feat/a",
      base: "origin/main",
      host: "dev.example.com",
    });
  });
});
