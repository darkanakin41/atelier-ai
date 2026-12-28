import { expect, it } from "vitest";
import { activeWorkspaceRoot, workspaceRoots } from "./workspaceRoots";

it("lists the primary folder first and each folder once", () => {
  expect(workspaceRoots({ folder: "/a" })).toEqual(["/a"]);
  expect(workspaceRoots({ folder: "/a", folders: ["/b", "/a"] })).toEqual(["/a", "/b"]);
});

it("shows the stored root only while the workspace still has it", () => {
  const workspace = { id: "w", folder: "/a", folders: ["/a", "/b"] };
  expect(activeWorkspaceRoot(workspace, { w: "/b" })).toBe("/b");
  expect(activeWorkspaceRoot(workspace, { w: "/gone" })).toBe("/a");
  expect(activeWorkspaceRoot(workspace, {})).toBe("/a");
});
