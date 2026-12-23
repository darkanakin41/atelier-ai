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
  it("restores the saved reviews", async () => {
    mockGet.mockResolvedValue({ ws1: { "/p:": review("Saved.") } });
    await store().load();
    expect(mockGet).toHaveBeenCalledWith("reviews");
    expect(store().reviews).toEqual({ ws1: { "/p:": review("Saved.") } });
  });

  it("starts empty when nothing valid is saved", async () => {
    for (const saved of [null, "corrupt"]) {
      mockGet.mockResolvedValue(saved);
      await store().load();
      expect(store().reviews).toEqual({});
    }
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

  it("never writes over saved reviews that were not read yet", async () => {
    useDiffReviews.setState({ loaded: false });
    store().update("ws1", "/p:", () => ({ notes: "early" }));
    await vi.runAllTimersAsync();
    expect(mockSet).not.toHaveBeenCalled();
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
