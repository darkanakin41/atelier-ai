import { describe, it, expect, beforeEach } from "vitest";
import { useRecentFiles } from "./recentFiles";

beforeEach(() => {
  useRecentFiles.setState({ files: {} });
});

describe("useRecentFiles.add", () => {
  it("adds a file to the workspace list", () => {
    useRecentFiles.getState().add("ws1", { name: "foo.ts", path: "/project/foo.ts" });
    expect(useRecentFiles.getState().files["ws1"]).toHaveLength(1);
  });

  it("prepends new files (most recent first)", () => {
    const add = useRecentFiles.getState().add;
    add("ws1", { name: "a.ts", path: "/a.ts" });
    add("ws1", { name: "b.ts", path: "/b.ts" });
    const files = useRecentFiles.getState().files["ws1"];
    expect(files[0].path).toBe("/b.ts");
    expect(files[1].path).toBe("/a.ts");
  });

  it("deduplicates by path, moving existing entry to front", () => {
    const add = useRecentFiles.getState().add;
    add("ws1", { name: "a.ts", path: "/a.ts" });
    add("ws1", { name: "b.ts", path: "/b.ts" });
    add("ws1", { name: "a.ts", path: "/a.ts" });
    const files = useRecentFiles.getState().files["ws1"];
    expect(files).toHaveLength(2);
    expect(files[0].path).toBe("/a.ts");
  });

  it("caps the list at 8 entries", () => {
    const add = useRecentFiles.getState().add;
    for (let i = 0; i < 10; i++) {
      add("ws1", { name: `file${i}.ts`, path: `/file${i}.ts` });
    }
    expect(useRecentFiles.getState().files["ws1"]).toHaveLength(8);
  });

  it("keeps the 8 most recently added when capping", () => {
    const add = useRecentFiles.getState().add;
    for (let i = 0; i < 10; i++) {
      add("ws1", { name: `file${i}.ts`, path: `/file${i}.ts` });
    }
    const paths = useRecentFiles.getState().files["ws1"].map((f) => f.path);
    expect(paths).toContain("/file9.ts");
    expect(paths).toContain("/file2.ts");
    expect(paths).not.toContain("/file0.ts");
    expect(paths).not.toContain("/file1.ts");
  });

  it("does not affect other workspaces", () => {
    useRecentFiles.getState().add("ws1", { name: "a.ts", path: "/a.ts" });
    expect(useRecentFiles.getState().files["ws2"]).toBeUndefined();
  });
});
