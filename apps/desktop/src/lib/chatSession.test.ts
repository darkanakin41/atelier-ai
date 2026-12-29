import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  invoke: vi.fn(),
  toastError: vi.fn(),
  layouts: {} as Record<string, unknown>,
  applySessionEvent: vi.fn(),
  markClaudeSessionStarted: vi.fn(),
  applyDerivedTitle: vi.fn(),
  markShellReady: vi.fn(),
  relaunchSession: vi.fn(),
  keepLaunchOption: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: m.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: m.toastError } }));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => m } }));

import type { ChatEvent } from "./chat";
import { answerChat, changeChatSetting, handleChatEvent, relaunchChat, sendChatMessage, startChat } from "./chatSession";
import { makeLeaf } from "./paneTree";
import type { Session } from "./workspaceTypes";
import { useChats } from "@/store/chat";

const session: Session = {
  sessionId: "s", kind: "agent", agentId: "claude", status: "idle", claudeSessionId: "c-1",
  launchOptions: { chat: true, model: "opus", planMode: true, extraArgs: "--x" },
};
const place = (s: Session) => { m.layouts = { w: { root: makeLeaf(s), activeSessionId: "s" } }; };
const statuses = () => m.applySessionEvent.mock.calls.map((c) => c[2]);
const approval: ChatEvent = { type: "approvalRequested", id: "r", tool: "Bash", summary: "", detail: "ls", subagent: false, remember: null };
const ended = (outcome: "completed" | "interrupted"): ChatEvent => ({ type: "turnEnded", outcome, message: null });

beforeEach(() => {
  vi.clearAllMocks();
  m.invoke.mockReset().mockResolvedValue([]);
  useChats.setState({ chats: {}, drafts: {} });
  place(session);
});

describe("startChat", () => {
  it("starts the agent with the launch options, then sends the first message", async () => {
    await startChat({ session, cwd: "/w", host: "prod", env: { A: "1" }, configDir: "/c", firstMessage: "Go" });
    expect(m.invoke.mock.calls[0]).toEqual(["chat_start", {
      args: { id: "s:0", sessionId: "c-1", resume: false, cwd: "/w", remoteHost: "prod", env: { A: "1" }, configDir: "/c", model: "opus", planMode: true, extraArgs: "--x" },
    }]);
    expect(m.invoke.mock.calls[1]).toEqual(["chat_send", expect.objectContaining({ id: "s:0", text: "Go", delivery: "now" })]);
    expect(m.markShellReady).toHaveBeenCalledWith("w", "s");
    expect(useChats.getState().chats["s:0"].phase).toBe("ready");
  });

  it("starts once, also when the pane mounts again", async () => {
    await Promise.all([startChat({ session, cwd: "/w" }), startChat({ session, cwd: "/w" })]);
    expect(m.invoke).toHaveBeenCalledTimes(1);
  });

  it("shows a resumed conversation and does not send the first message again", async () => {
    m.invoke.mockResolvedValue([{ type: "text", id: "t", text: "Before" }]);
    await startChat({ session: { ...session, claudeSessionStarted: true }, cwd: "/w", firstMessage: "Go" });
    expect(m.invoke).toHaveBeenCalledTimes(1);
    expect(useChats.getState().chats["s:0"].entries).toEqual([{ kind: "text", id: "t", text: "Before" }]);
    expect(m.applySessionEvent).not.toHaveBeenCalled();
  });

  it("shows why it could not start", async () => {
    m.invoke.mockRejectedValue("Claude Code is not installed");
    await startChat({ session, cwd: "/w" });
    expect(useChats.getState().chats["s:0"]).toMatchObject({ phase: "exited", entries: [{ text: "Claude Code is not installed" }] });
    expect(statuses()).toEqual(["exited"]);
  });
});

describe("handleChatEvent", () => {
  beforeEach(() => useChats.getState().open("s:0"));

  it("moves the pane's status with the turn and its requests", () => {
    for (const event of [{ type: "turnStarted" }, approval, { ...approval, id: "r2" }, { type: "requestClosed", id: "r" }, { type: "requestClosed", id: "r2" }, ended("completed")] as ChatEvent[]) {
      handleChatEvent("s:0", event);
    }
    expect(statuses()).toEqual(["submitted", "blocked", "blocked", "submitted", "done"]);
  });

  it("is not done while a queued message goes out, but is after a stop", () => {
    handleChatEvent("s:0", { type: "queue", items: [{ id: "q", text: "next" }] });
    handleChatEvent("s:0", ended("completed"));
    expect(statuses()).toEqual([]);
    handleChatEvent("s:0", ended("interrupted"));
    expect(statuses()).toEqual(["done"]);
  });

  it("records the exit code", () => {
    handleChatEvent("s:0", { type: "exited", code: 3, message: null });
    expect(m.applySessionEvent).toHaveBeenCalledWith("w", "s", "exited", 3);
  });

  it("names the pane after its first message and marks the conversation as started", () => {
    handleChatEvent("s:0", { type: "userMessage", id: "m", text: "Fix the login bug", waiting: false });
    handleChatEvent("s:0", { type: "info", model: null, mode: null, effort: null });
    expect(m.markClaudeSessionStarted).not.toHaveBeenCalled();
    handleChatEvent("s:0", { type: "userMessageRead", id: "m" });
    expect(m.applyDerivedTitle).toHaveBeenCalledWith("w", "s", expect.stringContaining("Fix the login bug"));
    expect(m.markClaudeSessionStarted).toHaveBeenCalledWith("w", "s");
    place({ ...session, name: "Mine" });
    m.applyDerivedTitle.mockClear();
    handleChatEvent("s:0", { type: "userMessage", id: "m2", text: "More", waiting: false });
    expect(m.applyDerivedTitle).not.toHaveBeenCalled();
  });

  it("ignores an event for a closed pane", () => {
    m.layouts = {};
    handleChatEvent("s:0", { type: "turnStarted" });
    expect(m.applySessionEvent).not.toHaveBeenCalled();
  });
});

it("reports a message or an answer that did not reach the agent", async () => {
  m.invoke.mockRejectedValue("gone");
  expect(await sendChatMessage("s:0", "x", "now")).toBe(false);
  expect(await answerChat("s:0", "r", { type: "deny" })).toBe(false);
  expect(m.toastError).toHaveBeenLastCalledWith("Nothing was sent", { description: "gone" });
});

it("keeps a changed model or effort for the next start, but no mode and nothing that failed", async () => {
  await changeChatSetting("w", session, { type: "mode", value: "bypassPermissions" });
  expect(m.invoke).toHaveBeenCalledWith("chat_set", { id: "s:0", setting: { type: "mode", value: "bypassPermissions" } });
  expect(m.keepLaunchOption).not.toHaveBeenCalled();
  await changeChatSetting("w", session, { type: "effort", value: "max" });
  expect(m.keepLaunchOption.mock.calls).toEqual([["w", "s", { effort: "max" }]]);
  m.invoke.mockRejectedValue("gone");
  await changeChatSetting("w", session, { type: "model", value: "opus" });
  expect(m.keepLaunchOption).toHaveBeenCalledTimes(1);
});

it("closes the terminal before the chat takes over its conversation", async () => {
  await relaunchChat("w", { ...session, launchOptions: {} }, true);
  expect(m.invoke.mock.calls).toEqual([["pty_stop", { id: "s:0" }]]);
  expect(m.relaunchSession).toHaveBeenCalledWith("w", "s", true);
});

it("waits for the process to end before the conversation opens elsewhere", async () => {
  useChats.getState().open("s:0");
  let stopped = () => {};
  m.invoke.mockReturnValue(new Promise<void>((resolve) => { stopped = resolve; }));
  const relaunch = relaunchChat("w", session, false);
  expect(m.relaunchSession).not.toHaveBeenCalled();
  stopped();
  await relaunch;
  expect(m.relaunchSession).toHaveBeenCalledWith("w", "s", false);
});
