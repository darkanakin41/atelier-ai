import { describe, expect, it } from "vitest";
import { applyChatEvent, chatTranscript, isChatSession, NEW_CHAT, unsentText, type ChatEvent, type ChatState } from "./chat";

const play = (events: ChatEvent[], from: ChatState = NEW_CHAT) => events.reduce(applyChatEvent, from);
const tool = (id: string): ChatEvent => ({ type: "toolStarted", id, tool: "Bash", summary: "List", detail: "ls", subagent: false });

describe("applyChatEvent", () => {
  it("builds one text entry from its pieces and replaces it with the final text", () => {
    const streaming = play([{ type: "textDelta", id: "t", text: "Hel" }, { type: "textDelta", id: "t", text: "lo" }]);
    expect(streaming.entries).toEqual([{ kind: "text", id: "t", text: "Hello" }]);
    expect(play([{ type: "text", id: "t", text: "Hello!" }], streaming).entries).toEqual([{ kind: "text", id: "t", text: "Hello!" }]);
  });

  it("marks a waiting message as read", () => {
    const sent = play([{ type: "userMessage", id: "m", text: "hi", waiting: true }]);
    expect(play([{ type: "userMessageRead", id: "m" }], sent).entries).toEqual([{ kind: "user", id: "m", text: "hi", waiting: false }]);
    expect(play([{ type: "userMessageRead", id: "other" }], sent).entries).toEqual(sent.entries);
  });

  it("completes the tool call of the same id, and ignores a result without a call", () => {
    const state = play([tool("a"), tool("b"), { type: "toolEnded", id: "a", output: "x", failed: true }]);
    expect(state.entries).toMatchObject([{ id: "a", state: "failed", output: "x" }, { id: "b", state: "running" }]);
    expect(play([{ type: "toolEnded", id: "zz", output: "", failed: false }], state)).toBe(state);
  });

  it("says why a turn stopped and leaves no tool running", () => {
    const state = play([{ type: "turnStarted" }, tool("a"), { type: "turnEnded", outcome: "interrupted", message: null }]);
    expect(state.working).toBe(false);
    expect(state.entries).toMatchObject([{ state: "stopped" }, { kind: "notice", text: "Stopped", tone: "neutral" }]);
    const failed = play([{ type: "turnEnded", outcome: "failed", message: "No credit" }]);
    expect(failed.entries).toMatchObject([{ text: "No credit", tone: "danger" }]);
    expect(play([{ type: "turnEnded", outcome: "completed", message: null }]).entries).toEqual([]);
  });

  it("keeps requests in order until each is closed", () => {
    const question: ChatEvent = { type: "questionRequested", id: "q", intro: null, questions: [] };
    const approval: ChatEvent = { type: "approvalRequested", id: "r", tool: "Bash", summary: "", detail: "ls", subagent: false, remember: null };
    const state = play([approval, question]);
    expect(state.requests.map((r) => r.id)).toEqual(["r", "q"]);
    expect(play([{ type: "requestClosed", id: "r" }], state).requests).toEqual([question]);
  });

  it("drops what waited on the agent when it exits, and shows its last words", () => {
    const state = play([
      { type: "turnStarted" },
      { type: "questionRequested", id: "q", intro: null, questions: [] },
      { type: "exited", code: 1, message: "Not logged in" },
    ]);
    expect(state).toMatchObject({ phase: "exited", working: false, requests: [], entries: [{ text: "Not logged in", tone: "danger" }] });
    expect(play([{ type: "exited", code: 0, message: null }]).entries).toEqual([]);
  });

  it("keeps the last known model and mode, the queue and notices", () => {
    const state = play([
      { type: "info", model: "haiku", mode: "default", effort: "high" },
      { type: "info", model: null, mode: "plan", effort: null },
      { type: "settingChanged", setting: { type: "model", value: "haiku" } },
      { type: "options", modes: [], models: [] },
      { type: "queue", items: [{ id: "m", text: "next" }] },
      { type: "notice", text: "raw" },
    ]);
    expect(state).toMatchObject({ model: "haiku", mode: "plan", effort: "high", options: { modes: [], models: [] }, queue: [{ id: "m" }], entries: [{ kind: "notice", text: "raw" }] });
  });
});

it("writes the conversation as text", () => {
  const { entries } = play([
    { type: "userMessage", id: "m", text: "a\nb", waiting: false },
    tool("t"),
    { type: "toolEnded", id: "t", output: "file", failed: false },
    { type: "text", id: "x", text: "Done" },
  ]);
  expect(chatTranscript(entries)).toBe("> a\n> b\n\n[Bash] ls\nfile\n\nDone");
});

it("knows a chat session from its launch options", () => {
  expect(isChatSession({ kind: "agent", launchOptions: { chat: true } })).toBe(true);
  expect(isChatSession({ kind: "agent", launchOptions: {} })).toBe(false);
  expect(isChatSession({ kind: "terminal", launchOptions: { chat: true } })).toBe(false);
});

it("drops what a reset forgot, and keeps what the user wrote and the agent did not read", () => {
  const user = (id: string, waiting: boolean) => ({ type: "userMessage" as const, id, text: id, waiting });
  const chat = [user("read", false), user("a", true), user("b", true), { type: "queue" as const, items: [{ id: "q", text: "q" }] }].reduce(applyChatEvent, NEW_CHAT);
  expect(unsentText(chat, "draft")).toBe("a\n\nb\n\nq\n\ndraft");
  expect(unsentText(undefined, undefined)).toBe("");
  const ids = (event: ChatEvent) => applyChatEvent(chat, event).entries.map((e) => e.id);
  expect(ids({ type: "conversationReset" })).toEqual(["a", "b"]);
  expect(ids({ type: "userMessageReturned", id: "a" })).toEqual(["read", "b"]);
});
