import { createRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import type { TerminalHandle } from "@/components/Terminal";
import { NEW_CHAT, type ChatState } from "@/lib/chat";
import type { Session } from "@/lib/workspaceTypes";
import { useChats } from "@/store/chat";
import { ChatView } from "./ChatView";

const m = vi.hoisted(() => ({
  startChat: vi.fn(), sendChatMessage: vi.fn(), sendQueuedNow: vi.fn(), removeQueued: vi.fn(), interruptChat: vi.fn(), answerChat: vi.fn(), trustAndStartChat: vi.fn(),
}));
vi.mock("@/lib/chatSession", () => m);
Element.prototype.scrollTo = () => {};

const session: Session = { sessionId: "s", kind: "agent", status: "idle", launchOptions: { chat: true } };
const onResume = vi.fn();
const onSetting = vi.fn();
const onOpenInTerminal = vi.fn();
const onShortcut = vi.fn(() => false);
const setChat = (over: Partial<ChatState>) => useChats.setState({ chats: { "s:0": { ...NEW_CHAT, phase: "ready", ...over } } });
const show = () => {
  const ref = createRef<TerminalHandle>();
  render(<ChatView ref={ref} launch={{ session, agentId: "claude", cwd: "/w" }} visible onShortcut={onShortcut} onResume={onResume} onOpenInTerminal={onOpenInTerminal} onSetting={onSetting} />);
  return ref.current!;
};
const composer = () => screen.getByRole("textbox", { name: "Message Claude" });

beforeEach(() => {
  vi.clearAllMocks();
  m.sendChatMessage.mockResolvedValue(true);
  useChats.setState({ chats: {}, drafts: {} });
});

describe("ChatView", () => {
  it("asks for trust in the place of the composer", () => {
    setChat({ phase: "untrusted", untrustedFolder: "/repo" });
    show();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open in terminal" }));
    expect(onOpenInTerminal).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Trust and start" }));
    expect(m.trustAndStartChat).toHaveBeenCalledWith({ session, agentId: "claude", cwd: "/w" }, "/repo");
  });

  it("starts its chat, and cannot send before it is ready", () => {
    show();
    expect(m.startChat).toHaveBeenCalledWith({ session, agentId: "claude", cwd: "/w" });
    fireEvent.change(composer(), { target: { value: "hi" } });
    fireEvent.keyDown(composer(), { key: "Enter" });
    expect(m.sendChatMessage).not.toHaveBeenCalled();
    expect(composer()).toHaveValue("hi");
  });

  it("sends on Enter, queues on Ctrl+Enter, and keeps Shift+Enter for a new line", () => {
    setChat({ working: true });
    show();
    for (const keys of [{}, { ctrlKey: true }, { shiftKey: true }, { isComposing: true }]) {
      fireEvent.change(composer(), { target: { value: " hi " } });
      fireEvent.keyDown(composer(), { key: "Enter", ...keys });
    }
    expect(m.sendChatMessage.mock.calls).toEqual([["s:0", "hi", "now"], ["s:0", "hi", "afterTurn"]]);
  });

  it("gives the text back when it was not sent", async () => {
    setChat({});
    m.sendChatMessage.mockResolvedValue(false);
    show();
    fireEvent.change(composer(), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(composer()).toHaveValue("");
    await waitFor(() => expect(composer()).toHaveValue("hi"));
  });

  it("stops with Escape only while the agent works", () => {
    setChat({});
    show();
    fireEvent.keyDown(composer(), { key: "Escape" });
    expect(m.interruptChat).not.toHaveBeenCalled();
    act(() => setChat({ working: true }));
    fireEvent.keyDown(composer(), { key: "Escape" });
    expect(m.interruptChat).toHaveBeenCalledWith("s:0");
  });

  it("offers the app's shortcuts from the composer", () => {
    setChat({});
    show();
    fireEvent.keyDown(composer(), { key: "2", ctrlKey: true });
    expect(onShortcut).toHaveBeenCalledTimes(1);
  });

  it("lists queued messages with their actions", () => {
    setChat({ working: true, queue: [{ id: "q1", text: "next thing" }] });
    show();
    expect(screen.getByText("next thing")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send now" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove from the queue" }));
    expect(m.sendQueuedNow).toHaveBeenCalledWith("s:0", "q1");
    expect(m.removeQueued).toHaveBeenCalledWith("s:0", "q1");
  });

  it("shows one request at a time and answers that one", () => {
    const ask = (id: string) => ({ type: "questionRequested" as const, id, intro: null, questions: [{ question: `${id}?`, header: "", multiSelect: false, required: true, custom: true, options: [] }] });
    setChat({ working: true, requests: [ask("first"), ask("second")] });
    show();
    expect(screen.getByText(/2 requests wait/)).toBeInTheDocument();
    expect(screen.queryByText("second?")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(m.answerChat).toHaveBeenCalledWith("s:0", "first", { type: "deny" });
  });

  it("offers to resume after the agent exits", () => {
    setChat({ phase: "exited" });
    show();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onResume).toHaveBeenCalled();
  });

  it("says when only the connection ended", () => {
    setChat({ phase: "exited" });
    const lost = { ...session, status: "exited" as const, exitCode: 255 };
    render(<ChatView launch={{ agentId: "claude", session: lost, cwd: "/w", host: "prod" }} visible onShortcut={onShortcut} onResume={onResume} onOpenInTerminal={onOpenInTerminal} onSetting={onSetting} />);
    expect(screen.getByText(/connection to prod ended/)).toBeInTheDocument();
  });

  it("shows each kind of entry, with the tool call's text on demand", () => {
    setChat({
      entries: [
        { kind: "user", id: "u", text: "question", waiting: true },
        { kind: "text", id: "t", text: "**answer**" },
        { kind: "tool", id: "c", tool: "Bash", summary: "List files", detail: "ls -la", subagent: false, state: "done", output: "a.txt" },
        { kind: "notice", id: "n", text: "Stopped", tone: "neutral" },
      ],
    });
    const handle = show();
    for (const text of ["question", "answer", "Stopped", /reads this after/]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText("a.txt")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /List files/ }));
    expect(screen.getByText("ls -la")).toBeInTheDocument();
    expect(screen.getByText("a.txt")).toBeInTheDocument();
    expect(handle.exportBuffer()).toContain("[Bash] ls -la\na.txt");
  });

  it("puts inserted text in the draft, from the pane and from the window event", () => {
    setChat({});
    const handle = show();
    act(() => handle.insertText("one"));
    act(() => void window.dispatchEvent(new CustomEvent("insert-text:s", { detail: "two" })));
    expect(composer()).toHaveValue("one\ntwo");
    expect(composer()).toHaveFocus();
  });
});
