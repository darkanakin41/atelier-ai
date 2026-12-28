import { expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn().mockResolvedValue(null) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { readFolderDiff } from "./folderDiff";

it("reads the diff on the machine that has the folder", async () => {
  await readFolderDiff("/a", undefined, "staged");
  await readFolderDiff("/a", "box", "all", "abc");
  expect(invoke.mock.calls).toEqual([
    ["read_git_diff", { folder: "/a", scope: "staged" }],
    ["read_remote_git_diff", { host: "box", folder: "/a", scope: "all", base: "abc" }],
  ]);
});
