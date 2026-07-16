import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockGet, mockSet, mockSave } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockSave: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = mockGet;
    set = mockSet;
    save = mockSave;
  },
}));

const { useRecentFiles } = await import("./recentFiles");

beforeEach(() => {
  useRecentFiles.setState({ files: {}, loaded: false });
  mockGet.mockReset();
  mockSet.mockReset().mockResolvedValue(undefined);
  mockSave.mockReset().mockResolvedValue(undefined);
});

describe("useRecentFiles.load", () => {
  it("applies an empty record when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useRecentFiles.getState().load();
    expect(useRecentFiles.getState().files).toEqual({});
    expect(useRecentFiles.getState().loaded).toBe(true);
  });

  it("restores persisted files", async () => {
    const saved = { ws1: [{ name: "a.ts", path: "/a.ts" }] };
    mockGet.mockResolvedValue(saved);
    await useRecentFiles.getState().load();
    expect(useRecentFiles.getState().files).toEqual(saved);
    expect(mockGet).toHaveBeenCalledWith("files");
  });
});

describe("useRecentFiles.add", () => {
  it("adds a file to the workspace list", () => {
    useRecentFiles.getState().add("ws1", { name: "foo.ts", path: "/project/foo.ts" });
    expect(useRecentFiles.getState().files["ws1"]).toHaveLength(1);
  });

  it("persists the updated files map to the store", async () => {
    useRecentFiles.getState().add("ws1", { name: "foo.ts", path: "/project/foo.ts" });
    expect(mockSet).toHaveBeenCalledWith("files", {
      ws1: [{ name: "foo.ts", path: "/project/foo.ts" }],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("saves only after set resolves, not concurrently", async () => {
    let resolveSet!: () => void;
    mockSet.mockReturnValue(new Promise<void>((res) => { resolveSet = res; }));
    useRecentFiles.getState().add("ws1", { name: "foo.ts", path: "/project/foo.ts" });
    await Promise.resolve();
    expect(mockSave).not.toHaveBeenCalled();
    resolveSet();
    await Promise.resolve();
    await Promise.resolve();
    expect(mockSave).toHaveBeenCalledTimes(1);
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
