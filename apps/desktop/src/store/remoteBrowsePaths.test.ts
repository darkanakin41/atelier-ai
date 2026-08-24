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

const { useRemoteBrowsePaths } = await import("./remoteBrowsePaths");

beforeEach(() => {
  useRemoteBrowsePaths.setState({ paths: {}, loaded: false });
  mockGet.mockReset();
  mockSet.mockReset().mockResolvedValue(undefined);
  mockSave.mockReset().mockResolvedValue(undefined);
});

describe("useRemoteBrowsePaths.load", () => {
  it("applies an empty object when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useRemoteBrowsePaths.getState().load();
    expect(useRemoteBrowsePaths.getState().paths).toEqual({});
    expect(useRemoteBrowsePaths.getState().loaded).toBe(true);
  });

  it("restores persisted paths", async () => {
    const saved = { "host-a": ["~/projects"] };
    mockGet.mockResolvedValue(saved);
    await useRemoteBrowsePaths.getState().load();
    expect(useRemoteBrowsePaths.getState().paths).toEqual(saved);
    expect(mockGet).toHaveBeenCalledWith("paths");
  });
});

describe("useRemoteBrowsePaths.record", () => {
  it("adds a path for a host", () => {
    useRemoteBrowsePaths.getState().record("host-a", "~/projects");
    expect(useRemoteBrowsePaths.getState().paths["host-a"]).toEqual(["~/projects"]);
  });

  it("persists the updated paths to the store", () => {
    useRemoteBrowsePaths.getState().record("host-a", "~/projects");
    expect(mockSet).toHaveBeenCalledWith("paths", { "host-a": ["~/projects"] });
  });

  it("prepends new paths (most recent first)", () => {
    const record = useRemoteBrowsePaths.getState().record;
    record("host-a", "~/projects");
    record("host-a", "~/projects/api");
    expect(useRemoteBrowsePaths.getState().paths["host-a"]).toEqual([
      "~/projects/api",
      "~/projects",
    ]);
  });

  it("deduplicates by path, moving the existing entry to the front", () => {
    const record = useRemoteBrowsePaths.getState().record;
    record("host-a", "~/projects");
    record("host-a", "~/other");
    record("host-a", "~/projects");
    expect(useRemoteBrowsePaths.getState().paths["host-a"]).toEqual([
      "~/projects",
      "~/other",
    ]);
  });

  it("caps the list at 5 entries per host", () => {
    const record = useRemoteBrowsePaths.getState().record;
    for (let i = 0; i < 8; i++) record("host-a", `~/dir-${i}`);
    expect(useRemoteBrowsePaths.getState().paths["host-a"]).toHaveLength(5);
    expect(useRemoteBrowsePaths.getState().paths["host-a"][0]).toBe("~/dir-7");
  });

  it("keeps hosts independent", () => {
    const record = useRemoteBrowsePaths.getState().record;
    record("host-a", "~/a");
    record("host-b", "~/b");
    expect(useRemoteBrowsePaths.getState().paths).toEqual({
      "host-a": ["~/a"],
      "host-b": ["~/b"],
    });
  });
});
