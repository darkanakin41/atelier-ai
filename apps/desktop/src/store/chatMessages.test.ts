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

const { useChatMessages, chatMessagesFor, recordChatMessages } = await import("./chatMessages");

const record = (id: string, createdAt = 0) =>
  ({ id, role: "assistant" as const, kind: "text" as const, text: id, raw: {}, createdAt });

beforeEach(() => {
  useChatMessages.setState({ messages: {}, loaded: false });
  mockGet.mockReset();
  mockSet.mockReset().mockResolvedValue(undefined);
  mockSave.mockReset().mockResolvedValue(undefined);
});

describe("useChatMessages.load", () => {
  it("applies an empty record when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useChatMessages.getState().load();
    expect(useChatMessages.getState().messages).toEqual({});
    expect(useChatMessages.getState().loaded).toBe(true);
  });

  it("restores persisted messages, keyed by session id", async () => {
    const saved = { s1: [record("m1")] };
    mockGet.mockResolvedValue(saved);
    await useChatMessages.getState().load();
    expect(useChatMessages.getState().messages).toEqual(saved);
    expect(mockGet).toHaveBeenCalledWith("sessions");
  });
});

describe("useChatMessages.record", () => {
  it("adds a message under its session id", () => {
    useChatMessages.getState().record("s1", record("m1"));
    expect(useChatMessages.getState().messages["s1"]).toHaveLength(1);
  });

  it("does not merge messages from two different sessions", () => {
    useChatMessages.getState().record("s1", record("m1"));
    useChatMessages.getState().record("s2", record("m2"));
    expect(useChatMessages.getState().messages["s1"]).toHaveLength(1);
    expect(useChatMessages.getState().messages["s2"]).toHaveLength(1);
  });

  it("deduplicates by message id rather than recording a second copy", () => {
    useChatMessages.getState().record("s1", record("m1"));
    useChatMessages.getState().record("s1", record("m1"));
    expect(useChatMessages.getState().messages["s1"]).toHaveLength(1);
  });

  it("persists the updated map after each record", async () => {
    useChatMessages.getState().record("s1", record("m1"));
    expect(mockSet).toHaveBeenCalledWith("sessions", { s1: [record("m1")] });
    await Promise.resolve();
    await Promise.resolve();
    expect(mockSave).toHaveBeenCalledTimes(1);
  });
});

describe("recordChatMessages", () => {
  it("records a batch given oldest-first in the same order as repeated record() calls", () => {
    recordChatMessages("s1", [record("m1"), record("m2"), record("m3")]);
    expect(chatMessagesFor("s1").map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
  });

  it("persists once for the whole batch instead of once per record", () => {
    recordChatMessages("s1", [record("m1"), record("m2"), record("m3")]);
    expect(mockSet).toHaveBeenCalledTimes(1);
    expect(mockSet).toHaveBeenCalledWith("sessions", { s1: [record("m3"), record("m2"), record("m1")] });
  });

  it("keeps existing history for the session, batch first", () => {
    useChatMessages.getState().record("s1", record("old"));
    mockSet.mockClear();
    recordChatMessages("s1", [record("m1")]);
    expect(chatMessagesFor("s1").map((m) => m.id)).toEqual(["old", "m1"]);
  });

  it("leaves other sessions untouched", () => {
    useChatMessages.getState().record("s2", record("other"));
    recordChatMessages("s1", [record("m1")]);
    expect(useChatMessages.getState().messages["s2"]).toHaveLength(1);
  });

  it("deduplicates against existing history and within the batch itself", () => {
    useChatMessages.getState().record("s1", record("dup"));
    recordChatMessages("s1", [record("dup"), record("m1"), record("m1")]);
    expect(chatMessagesFor("s1").map((m) => m.id)).toEqual(["dup", "m1"]);
  });

  it("does nothing at all for an empty batch", () => {
    recordChatMessages("s1", []);
    expect(useChatMessages.getState().messages["s1"]).toBeUndefined();
    expect(mockSet).not.toHaveBeenCalled();
  });
});

describe("chatMessagesFor", () => {
  it("returns an empty array for a session with no history", () => {
    expect(chatMessagesFor("unknown")).toEqual([]);
  });

  it("returns messages in chronological (oldest-first) order", () => {
    useChatMessages.getState().record("s1", record("m1"));
    useChatMessages.getState().record("s1", record("m2"));
    const ordered = chatMessagesFor("s1").map((m) => m.id);
    expect(ordered).toEqual(["m1", "m2"]);
  });
});
