import { expect, it } from "vitest";
import { workspaceRoots } from "./workspaceRoots";

it("lists the primary folder first and each folder once", () => {
  expect(workspaceRoots({ folder: "/a" })).toEqual(["/a"]);
  expect(workspaceRoots({ folder: "/a", folders: ["/b", "/a"] })).toEqual(["/a", "/b"]);
});
