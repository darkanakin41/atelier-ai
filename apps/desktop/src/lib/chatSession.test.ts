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
  adoptConversation: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: m.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: m.toastError } }));
const settings = vi.hoisted(() => ({ trustedChatFolders: {} as Record<string, string[]>, update: vi.fn() }));
vi.mock("@/store/settings", () => ({ useSettings: { getState: () => settings } }));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => m } }));

import type { ChatEvent } from "./chat";
import { answerChat, changeChatSetting, handleChatEvent, relaunchChat, sendChatMessage, startChat, trustAndStartChat } from "./chatSession";
import { makeLeaf } from "./paneTree";
import type { Session } from "./workspaceTypes";
import { useChats } from "@/store/chat";

const session: Session = {
  sessionId: "s", kind: "agent", agentId: "claude", status: "idle", claudeSessionId: "c-1",
  launchOptions: { chat: true, model: "opus", planMode: true, extraArgs: "--x" },
};
const place = (s: Session) => { m.layouts = { w: { root: makeLeaf(s), activeSessionId: "s" } }; };
const started = (...history: ChatEvent[]) => ({ type: "started", history });
const statuses = () => m.applySessionEvent.mock.calls.map((c) => c[2]);
const approval: ChatEvent = { type: "approvalRequested", id: "r", tool: "Bash", summary: "", detail: "ls", subagent: false, remember: null };
const ended = (outcome: "completed" | "interrupted"): ChatEvent => ({ type: "turnEnded", outcome, message: null });

beforeEach(() => {
  vi.clearAllMocks();
  m.invoke.mockReset().mockResolvedValue(started());
  settings.trustedChatFolders = {};
  settings.update.mockImplementation((patch) => Object.assign(settings, patch));
  useChats.setState({ chats: {}, drafts: {} });
  place(session);
});

describe("startChat", () => {
  it("starts the agent with the launch options, then sends the first message", async () => {
    await startChat({ session, agentId: "claude", cwd: "/w", host: "prod", env: { A: "1" }, configDir: "/c", firstMessage: "Go" });
    expect(m.invoke.mock.calls[0]).toEqual(["chat_start", {
      args: { id: "s:0", agent: "claude", sessionId: "c-1", resume: false, cwd: "/w", remoteHost: "prod", env: { A: "1" }, configDir: "/c", model: "opus", planMode: true, extraArgs: "--x", trustedFolders: [] },
    }]);
    expect(m.invoke.mock.calls[1]).toEqual(["chat_send", expect.objectContaining({ id: "s:0", text: "Go", delivery: "now" })]);
    expect(m.markShellReady).toHaveBeenCalledWith("w", "s");
    expect(useChats.getState().chats["s:0"].phase).toBe("ready");
  });

  it("gives OpenCode the conversation id in its own form", async () => {
    await startChat({ session: { ...session, claudeSessionId: "ab-c" }, agentId: "opencode", cwd: "/w" });
    expect(m.invoke.mock.calls[0]).toEqual(["chat_start", { args: expect.objectContaining({ agent: "opencode", sessionId: "ses_abc" }) }]);
  });

  it("starts once, also when the pane mounts again", async () => {
    await Promise.all([startChat({ session, agentId: "claude", cwd: "/w" }), startChat({ session, agentId: "claude", cwd: "/w" })]);
    expect(m.invoke).toHaveBeenCalledTimes(1);
  });

  it("shows a resumed conversation and does not send the first message again", async () => {
    m.invoke.mockResolvedValue(started({ type: "text", id: "t", text: "Before" }));
    await startChat({ session: { ...session, claudeSessionStarted: true }, agentId: "claude", cwd: "/w", firstMessage: "Go" });
    expect(m.invoke).toHaveBeenCalledTimes(1);
    expect(useChats.getState().chats["s:0"].entries).toEqual([{ kind: "text", id: "t", text: "Before" }]);
    expect(m.applySessionEvent).not.toHaveBeenCalled();
  });

  it("runs nothing in an untrusted folder, and starts once the user trusts it", async () => {
    settings.trustedChatFolders = { local: ["/other"], prod: ["/old"] };
    m.invoke.mockResolvedValueOnce({ type: "untrusted", folder: "/repo" });
    const launch = { session, agentId: "claude" as const, cwd: "/repo/a", host: "prod", firstMessage: "Go" };
    await startChat(launch);
    expect(m.invoke).toHaveBeenCalledTimes(1);
    expect(useChats.getState().chats["s:0"]).toMatchObject({ phase: "untrusted", untrustedFolder: "/repo" });
    expect(m.markShellReady).toHaveBeenCalledWith("w", "s");
    await trustAndStartChat(launch, "/repo");
    expect(settings.update).toHaveBeenCalledWith({ trustedChatFolders: { local: ["/other"], prod: ["/old", "/repo"] } });
    expect(m.invoke.mock.calls[1]).toEqual(["chat_start", { args: expect.objectContaining({ trustedFolders: ["/old", "/repo"] }) }]);
    expect(m.invoke.mock.calls[2]).toEqual(["chat_send", expect.objectContaining({ text: "Go" })]);
    expect(useChats.getState().chats["s:0"].phase).toBe("ready");
  });

  it("shows why it could not start", async () => {
    m.invoke.mockRejectedValue("Claude Code is not installed");
    await startChat({ session, agentId: "claude", cwd: "/w" });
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

it("keeps a model or effort that the agent took for the next start, but no mode", async () => {
  useChats.getState().open("s:0");
  await changeChatSetting("s:0", { type: "effort", value: "max" });
  expect(m.invoke).toHaveBeenCalledWith("chat_set", { id: "s:0", setting: { type: "effort", value: "max" } });
  expect(m.keepLaunchOption).not.toHaveBeenCalled();
  handleChatEvent("s:0", { type: "settingChanged", setting: { type: "effort", value: "max" } });
  handleChatEvent("s:0", { type: "settingChanged", setting: { type: "mode", value: "bypassPermissions" } });
  expect(m.keepLaunchOption.mock.calls).toEqual([["w", "s", { effort: "max" }]]);
});

it("follows the agent into the conversation after a reset", () => {
  useChats.getState().open("s:0");
  handleChatEvent("s:0", { type: "conversationStarted", id: "c-2" });
  expect(m.adoptConversation).toHaveBeenCalledWith("w", "s", "c-2");
});

it("does not repeat the first message of a terminal that became a chat in its first turn", async () => {
  m.invoke.mockResolvedValue(started({ type: "userMessage", id: "u", text: "Go", waiting: false }));
  await startChat({ session, agentId: "claude", cwd: "/w", firstMessage: "Go" });
  expect(m.invoke).toHaveBeenCalledTimes(1);
  expect(m.markClaudeSessionStarted).toHaveBeenCalledWith("w", "s");
});

it("keeps the draft and the queue when the pane starts again", async () => {
  useChats.getState().open("s:0");
  useChats.getState().apply("s:0", [{ type: "queue", items: [{ id: "q", text: "queued" }] }]);
  useChats.getState().setDraft("s:0", "draft");
  await relaunchChat("w", session, true, "prod");
  expect(m.invoke.mock.calls).toEqual([["chat_stop", { id: "s:0" }]]);
  expect(useChats.getState()).toMatchObject({ chats: {}, drafts: { "s:1": "queued\n\ndraft" } });
});

it("opens a remote terminal only once Claude has ended on the host", async () => {
  useChats.getState().open("s:0");
  await relaunchChat("w", session, false, "prod");
  expect(m.invoke.mock.calls).toEqual([["chat_stop", { id: "s:0" }], ["chat_wait", { host: "prod", sessionId: "c-1" }]]);
  expect(m.relaunchSession).toHaveBeenCalledTimes(1);

  useChats.getState().open("s:0");
  useChats.getState().setDraft("s:0", "draft");
  m.invoke.mockImplementation((command) => (command === "chat_wait" ? Promise.reject("still running") : Promise.resolve()));
  await relaunchChat("w", session, false, "prod");
  expect(m.relaunchSession).toHaveBeenCalledTimes(1);
  expect(useChats.getState().chats["s:0"]).toMatchObject({ phase: "exited", entries: [{ text: "still running" }] });
  expect(useChats.getState().drafts["s:0"]).toBe("draft");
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

it("finds the conversation of an older Pi terminal before the chat opens it", async () => {
  const older = { ...session, launchOptions: {}, agentSessionStarted: true };
  const id = "0190abcd-1234-7abc-8def-1234567890ab";
  m.invoke.mockImplementation((command) => Promise.resolve(command === "discover_pi_session" ? id : undefined));
  await relaunchChat("w", older, true, undefined, "/work");
  expect(m.invoke.mock.calls).toEqual([["pty_stop", { id: "s:0" }], ["discover_pi_session", { cwd: "/work" }]]);
  expect(m.adoptConversation).toHaveBeenCalledWith("w", "s", id);
  expect(m.relaunchSession).toHaveBeenCalledWith("w", "s", true);
});
