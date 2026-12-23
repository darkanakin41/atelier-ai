import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockGet, mockSet, mockSave } = vi.hoisted(() => ({ mockGet: vi.fn(), mockSet: vi.fn(), mockSave: vi.fn() }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = mockGet;
    set = mockSet;
    save = mockSave;
  },
}));

import { useDiffReviews } from "./diffReviews";

const review = (notes: string) => ({ notes, comments: [], reviewed: {} });
const store = () => useDiffReviews.getState();

beforeEach(() => {
  vi.useFakeTimers();
  mockGet.mockReset();
  mockSet.mockReset().mockResolvedValue(undefined);
  mockSave.mockReset().mockResolvedValue(undefined);
  useDiffReviews.setState({ reviews: {}, loaded: true });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("load", () => {
  beforeEach(() => useDiffReviews.setState({ loaded: false }));

  it("restores the saved reviews", async () => {
    mockGet.mockResolvedValue({ ws1: { "/p:": review("Saved.") } });
    await store().load();
    expect(mockGet).toHaveBeenCalledWith("reviews");
    expect(store().reviews).toEqual({ ws1: { "/p:": review("Saved.") } });
  });

  it("starts empty when nothing valid is saved", async () => {
    for (const saved of [null, "corrupt"]) {
      useDiffReviews.setState({ loaded: false });
      mockGet.mockResolvedValue(saved);
      await store().load();
      expect(store().reviews).toEqual({});
    }
  });

  it("keeps edits made before it resolves on top of the saved reviews, and saves them", async () => {
    let resolveGet!: (saved: unknown) => void;
    mockGet.mockReturnValue(new Promise((resolve) => { resolveGet = resolve; }));
    const loading = store().load();
    store().update("ws1", "/p:", () => ({ notes: "early" }));
    store().clear("ws2");
    await vi.runAllTimersAsync();
    expect(mockSet).not.toHaveBeenCalled();

    const kept = { ...review("old"), reviewed: { "a.ts": "1:x" } };
    resolveGet({ ws1: { "/p:": kept, "/q:": review("q") }, ws2: { "/p:": review("gone") } });
    await loading;
    const expected = { ws1: { "/p:": { ...kept, notes: "early" }, "/q:": review("q") } };
    expect(store().reviews).toEqual(expected);
    await vi.runAllTimersAsync();
    expect(mockSet).toHaveBeenCalledExactlyOnceWith("reviews", expected);
  });

  it("does not undo later edits when it runs twice", async () => {
    mockGet.mockResolvedValue({});
    await store().load();
    store().update("ws1", "/p:", () => ({ notes: "typed" }));
    await store().load();
    expect(store().reviews).toEqual({ ws1: { "/p:": review("typed") } });
  });
});

describe("update", () => {
  it("changes one root of one workspace and keeps the other fields", () => {
    store().update("ws1", "/p:", () => ({ reviewed: { "a.ts": "1:x" } }));
    store().update("ws1", "/p:", (current) => ({ notes: `${Object.keys(current.reviewed)}` }));
    store().update("ws1", "/q:", () => ({ notes: "Other root." }));
    store().update("ws2", "/p:", () => ({ notes: "Other workspace." }));
    expect(store().reviews).toEqual({
      ws1: { "/p:": { notes: "a.ts", comments: [], reviewed: { "a.ts": "1:x" } }, "/q:": review("Other root.") },
      ws2: { "/p:": review("Other workspace.") },
    });
  });

  it("saves once, with the last value, after a burst of changes", async () => {
    store().update("ws1", "/p:", () => ({ notes: "a" }));
    store().update("ws1", "/p:", () => ({ notes: "ab" }));
    expect(mockSet).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(mockSet).toHaveBeenCalledExactlyOnceWith("reviews", { ws1: { "/p:": review("ab") } });
    expect(mockSave).toHaveBeenCalledOnce();
  });
});

describe("flush", () => {
  it("writes a pending change at once, and only once", async () => {
    store().update("ws1", "/p:", () => ({ notes: "last words" }));
    await store().flush();
    expect(mockSet).toHaveBeenCalledExactlyOnceWith("reviews", { ws1: { "/p:": review("last words") } });
    expect(mockSave).toHaveBeenCalledOnce();
    await vi.runAllTimersAsync();
    expect(mockSet).toHaveBeenCalledOnce();
  });

  it("writes nothing when nothing is pending", async () => {
    await store().flush();
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("waits for a write that already started", async () => {
    let finishSave!: () => void;
    mockSave.mockReturnValue(new Promise<void>((resolve) => { finishSave = resolve; }));
    store().update("ws1", "/p:", () => ({ notes: "a" }));
    await vi.runAllTimersAsync();
    const done = vi.fn();
    const flushed = store().flush().then(done);
    await vi.runAllTimersAsync();
    expect(done).not.toHaveBeenCalled();
    finishSave();
    await flushed;
    expect(done).toHaveBeenCalledOnce();
  });

  it("logs a failed write instead of blocking the quit", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mockSet.mockRejectedValue(new Error("disk full"));
    store().update("ws1", "/p:", () => ({ notes: "a" }));
    await expect(store().flush()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("clear", () => {
  it("removes the workspace's reviews and saves", async () => {
    useDiffReviews.setState({ reviews: { ws1: { "/p:": review("a") }, ws2: { "/p:": review("b") } } });
    store().clear("ws1");
    await vi.runAllTimersAsync();
    expect(store().reviews).toEqual({ ws2: { "/p:": review("b") } });
    expect(mockSet).toHaveBeenCalledWith("reviews", { ws2: { "/p:": review("b") } });
  });

  it("does nothing for a workspace without reviews", async () => {
    store().clear("ws1");
    await vi.runAllTimersAsync();
    expect(mockSet).not.toHaveBeenCalled();
  });
});
