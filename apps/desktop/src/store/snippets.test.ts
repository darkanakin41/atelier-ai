import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = disk.get;
    set = disk.set;
    save = disk.save;
  },
}));

import { useSnippets, type Snippet } from "./snippets";

const SAVED: Snippet = { id: "s1", name: "Review", text: "Review it", createdAt: 1 };
const state = () => useSnippets.getState();

beforeEach(() => {
  disk.get.mockReset().mockResolvedValue([SAVED]);
  disk.set.mockReset().mockResolvedValue(undefined);
  disk.save.mockReset().mockResolvedValue(undefined);
  useSnippets.setState({ snippets: [], loaded: false, answers: new Map() });
});

describe("useSnippets", () => {
  it("loads the saved snippets, or none", async () => {
    await state().load();
    expect(state()).toMatchObject({ snippets: [SAVED], loaded: true });

    useSnippets.setState({ snippets: [], loaded: false });
    disk.get.mockResolvedValue(undefined);
    await state().load();
    expect(state()).toMatchObject({ snippets: [], loaded: true });
  });

  it("keeps the saved snippets when one is created before the load", async () => {
    await state().create({ name: " Plan ", text: "a\nb", projectId: "p1" });
    expect(state().snippets).toEqual([
      SAVED,
      { id: expect.any(String), name: "Plan", text: "a\nb", projectId: "p1", createdAt: expect.any(Number) },
    ]);
    expect(disk.set).toHaveBeenCalledWith("snippets", state().snippets);
    expect(disk.save).toHaveBeenCalled();
  });

  it("writes nothing when the saved snippets cannot be read", async () => {
    disk.get.mockRejectedValue(new Error("disk"));
    await expect(state().create({ name: "Plan", text: "x" })).rejects.toThrow("disk");
    await expect(state().remove("s1")).rejects.toThrow("disk");
    await expect(state().markUsed("s1")).rejects.toThrow("disk");
    expect(disk.set).not.toHaveBeenCalled();
  });

  it("does not let a late load replace newer snippets", async () => {
    let answer: (snippets: Snippet[]) => void = () => {};
    disk.get.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const slow = state().load();
    await state().create({ name: "Plan", text: "x" });
    answer([SAVED]);
    await slow;
    expect(state().snippets).toHaveLength(2);
  });

  it("updates a snippet, back to all projects too", async () => {
    disk.get.mockResolvedValue([{ ...SAVED, projectId: "p1" }, { ...SAVED, id: "s2" }]);
    await state().update("s1", { name: " New ", text: "New text", projectId: undefined });
    expect(state().snippets).toEqual([
      { ...SAVED, name: "New", text: "New text", projectId: undefined },
      { ...SAVED, id: "s2" },
    ]);
    expect(disk.set).toHaveBeenCalledWith("snippets", state().snippets);
  });

  it("removes a snippet, and brings it back when the save fails", async () => {
    await state().load();
    disk.save.mockRejectedValueOnce(new Error("disk full"));
    await expect(state().remove("s1")).rejects.toThrow("disk full");
    expect(state().snippets).toEqual([SAVED]);

    await state().remove("s1");
    expect(state().snippets).toEqual([]);
  });

  it("records the last use", async () => {
    await state().markUsed("s1");
    expect(state().snippets[0].lastUsedAt).toEqual(expect.any(Number));
  });

  it("keeps the last answer of each variable, without saving it", () => {
    state().rememberAnswers(new Map([["ticket", "A-1"], ["area", "cart"]]));
    state().rememberAnswers(new Map([["ticket", "A-2"]]));
    expect([...state().answers]).toEqual([["ticket", "A-2"], ["area", "cart"]]);
    expect(disk.set).not.toHaveBeenCalled();
  });
});
