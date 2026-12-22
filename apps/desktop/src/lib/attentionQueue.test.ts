import { describe, expect, it } from "vitest";
import {
  attentionCategory,
  formatWaiting,
  matchesAttentionFilter,
  nextIndex,
  selectAttentionAt,
  selectedAttentionIndex,
  sortAttentionItems,
  type AttentionQueueItem,
} from "./attentionQueue";

function item(overrides: Partial<AttentionQueueItem> = {}): AttentionQueueItem {
  return {
    workspaceId: "ws",
    sessionId: "s",
    workspaceName: "api",
    sessionName: "api-server",
    waitingMs: 0,
    summary: "Waiting",
    ...overrides,
  };
}

describe("selectedAttentionIndex", () => {
  const [a, b, c] = ["a", "b", "c"].map((sessionId) => item({ sessionId }));
  const selectB = { workspaceId: "ws", sessionId: "b", index: 1 };

  it("follows the selected session when the list changes", () => {
    expect(selectedAttentionIndex([a, b, c], selectB)).toBe(1);
    expect(selectedAttentionIndex([b, c], selectB)).toBe(0);
    expect(selectedAttentionIndex([a, item({ workspaceId: "other", sessionId: "b" }), b], selectB)).toBe(2);
  });

  it("stays in place once the session has left, and inside the list", () => {
    expect(selectedAttentionIndex([a, c], selectB)).toBe(1);
    expect(selectedAttentionIndex([a], selectB)).toBe(0);
    expect(selectedAttentionIndex([], selectB)).toBe(0);
  });

  it("starts at the top", () => {
    expect(selectedAttentionIndex([a, b], null)).toBe(0);
  });
});

describe("selectAttentionAt", () => {
  const items = ["a", "b"].map((sessionId) => item({ sessionId }));

  it("names the session at the index", () => {
    expect(selectAttentionAt(items, 1, null)).toEqual({ workspaceId: "ws", sessionId: "b", index: 1 });
    expect(selectAttentionAt([], 0, null)).toBeNull();
  });

  it("returns the same object only when nothing changes", () => {
    const b = selectAttentionAt(items, 1, null);
    expect(selectAttentionAt(items, 1, b)).toBe(b);
    expect(selectAttentionAt([items[1]], 0, b)).toEqual({ ...b, index: 0 });
    expect(selectAttentionAt([items[0], item({ workspaceId: "other", sessionId: "b" })], 1, b)).not.toBe(b);
  });
});

describe("formatWaiting", () => {
  it("collapses anything under a minute", () => {
    expect(formatWaiting(0)).toBe("<1m");
    expect(formatWaiting(59_999)).toBe("<1m");
  });

  it("formats minutes, hours, and days", () => {
    expect(formatWaiting(60_000)).toBe("1m");
    expect(formatWaiting(6 * 60_000 + 30_000)).toBe("6m");
    expect(formatWaiting(60 * 60_000)).toBe("1h");
    expect(formatWaiting(25 * 60 * 60_000)).toBe("1d");
    expect(formatWaiting(3 * 24 * 60 * 60_000)).toBe("3d");
  });

  it("treats a negative age as just now", () => {
    expect(formatWaiting(-1)).toBe("<1m");
  });
});

describe("nextIndex", () => {
  it("moves forward and backward", () => {
    expect(nextIndex(1, 3, 1)).toBe(2);
    expect(nextIndex(1, 3, -1)).toBe(0);
  });

  it("wraps around both ends", () => {
    expect(nextIndex(2, 3, 1)).toBe(0);
    expect(nextIndex(0, 3, -1)).toBe(2);
  });

  it("stays put for a single row and an empty list", () => {
    expect(nextIndex(0, 1, 1)).toBe(0);
    expect(nextIndex(0, 0, 1)).toBe(0);
    expect(nextIndex(4, 0, -1)).toBe(0);
  });

  it("normalizes an out-of-range index", () => {
    expect(nextIndex(5, 3, 0)).toBe(2);
    expect(nextIndex(-1, 3, 0)).toBe(2);
  });
});

describe("sortAttentionItems", () => {
  it("orders the longest wait first without mutating the input", () => {
    const items = [item({ sessionId: "a", waitingMs: 1_000 }), item({ sessionId: "b", waitingMs: 9_000 }), item({ sessionId: "c", waitingMs: 5_000 })];
    const sorted = sortAttentionItems(items);

    expect(sorted.map((entry) => entry.sessionId)).toEqual(["b", "c", "a"]);
    expect(items.map((entry) => entry.sessionId)).toEqual(["a", "b", "c"]);
  });

  it("keeps equal waits in their original order", () => {
    const items = [item({ sessionId: "a", waitingMs: 1_000 }), item({ sessionId: "b", waitingMs: 1_000 })];
    expect(sortAttentionItems(items).map((entry) => entry.sessionId)).toEqual(["a", "b"]);
  });
});

describe("attention filters", () => {
  it("classifies tools into rail categories", () => {
    expect(attentionCategory(item({ tool: "Bash" }))).toBe("bash");
    expect(attentionCategory(item({ tool: "Shell" }))).toBe("bash");
    expect(attentionCategory(item({ tool: "Edit" }))).toBe("edit");
    expect(attentionCategory(item({ tool: "MultiEdit" }))).toBe("edit");
    expect(attentionCategory(item({ tool: "Write" }))).toBe("edit");
    expect(attentionCategory(item({ tool: "Review" }))).toBe("review");
    expect(attentionCategory(item({ tool: "WebFetch" }))).toBe("other");
    expect(attentionCategory(item())).toBe("other");
  });

  it("matches every item for All and only its category otherwise", () => {
    expect(matchesAttentionFilter(item({ tool: "Bash" }), "all")).toBe(true);
    expect(matchesAttentionFilter(item({ tool: "Bash" }), "bash")).toBe(true);
    expect(matchesAttentionFilter(item({ tool: "Bash" }), "edit")).toBe(false);
    expect(matchesAttentionFilter(item({ tool: "Edit" }), "edit")).toBe(true);
  });
});
