import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useChats } from "./chat";

const store = () => useChats.getState();

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(undefined);
  useChats.setState({ chats: {}, drafts: {} });
});

describe("chat store", () => {
  it("applies events only to an open chat", () => {
    store().apply("a", [{ type: "turnStarted" }]);
    expect(store().chats).toEqual({});
    store().open("a");
    store().apply("a", [{ type: "turnStarted" }]);
    expect(store().chats.a.working).toBe(true);
  });

  it("becomes ready once, with no call of the resumed conversation left running", () => {
    store().open("a");
    store().apply("a", [{ type: "toolStarted", id: "t", tool: "Bash", summary: "", detail: "", subagent: false }]);
    store().markReady("a");
    expect(store().chats.a).toMatchObject({ phase: "ready", entries: [{ state: "stopped" }] });
    store().apply("a", [{ type: "exited", code: 0, message: null }]);
    store().markReady("a");
    expect(store().chats.a.phase).toBe("exited");
  });

  it("adds text under an unsent draft", () => {
    store().appendDraft("a", "one");
    store().appendDraft("a", "two");
    expect(store().drafts.a).toBe("one\ntwo");
    store().setDraft("a", "");
    store().appendDraft("a", "three");
    expect(store().drafts.a).toBe("three");
  });

  it("closes the process of an open chat only", async () => {
    await store().close("a");
    expect(invoke).not.toHaveBeenCalled();
    store().open("a");
    store().setDraft("a", "x");
    await store().close("a");
    expect(invoke).toHaveBeenCalledWith("chat_stop", { id: "a" });
    expect(store()).toMatchObject({ chats: {}, drafts: {} });
  });
});
