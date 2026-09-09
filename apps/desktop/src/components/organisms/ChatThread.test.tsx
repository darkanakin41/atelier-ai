import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

const { useChatMessages } = await import("@/store/chatMessages");
const { ChatThread } = await import("./ChatThread");

const text = (id: string, role: "user" | "assistant" = "assistant") => ({
  id,
  role,
  kind: "text" as const,
  text: `text-${id}`,
  raw: {},
  createdAt: 0,
});

beforeEach(() => {
  useChatMessages.setState({ messages: {}, loaded: false });
});

describe("ChatThread", () => {
  it("shows an empty-state prompt when the session has no history", () => {
    render(<ChatThread sessionId="s1" />);
    expect(screen.getByText(/send a message to start/i)).toBeInTheDocument();
  });

  it("renders messages in chronological order", () => {
    useChatMessages.getState().record("s1", text("a"));
    useChatMessages.getState().record("s1", text("b"));
    render(<ChatThread sessionId="s1" />);
    const rendered = [screen.getByText("text-a"), screen.getByText("text-b")];
    // "a" was recorded first, so it must appear before "b" in document order.
    expect(rendered[0].compareDocumentPosition(rendered[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("only shows this session's own messages, not another session's", () => {
    useChatMessages.getState().record("s1", text("a"));
    useChatMessages.getState().record("s2", text("b"));
    render(<ChatThread sessionId="s1" />);
    expect(screen.getByText("text-a")).toBeInTheDocument();
    expect(screen.queryByText("text-b")).not.toBeInTheDocument();
  });

  it("renders a tool_use/tool_result pair as one tool card, not chat bubbles", () => {
    useChatMessages.getState().record("s1", {
      id: "t1",
      role: "assistant",
      kind: "tool_use",
      toolUseId: "t1",
      toolName: "Bash",
      raw: {},
      createdAt: 0,
    });
    useChatMessages.getState().record("s1", {
      id: "r1",
      role: "user",
      kind: "tool_result",
      toolUseId: "t1",
      text: "done",
      raw: {},
      createdAt: 1,
    });
    render(<ChatThread sessionId="s1" />);
    expect(screen.getByText("Bash")).toBeInTheDocument();
    expect(screen.queryByText("done")).not.toBeInTheDocument(); // collapsed by default
  });

  it("shows the working indicator instead of the empty-state prompt when working is true and there's no history yet", () => {
    render(<ChatThread sessionId="s1" working />);
    expect(screen.getByText("Claude is working…")).toBeInTheDocument();
    expect(screen.queryByText(/send a message to start/i)).not.toBeInTheDocument();
  });

  it("shows the working indicator below existing history while a turn is in flight", () => {
    useChatMessages.getState().record("s1", text("a"));
    render(<ChatThread sessionId="s1" working />);
    expect(screen.getByText("text-a")).toBeInTheDocument();
    expect(screen.getByText("Claude is working…")).toBeInTheDocument();
  });

  it("hides the working indicator once working is false again", () => {
    useChatMessages.getState().record("s1", text("a"));
    render(<ChatThread sessionId="s1" working={false} />);
    expect(screen.queryByText("Claude is working…")).not.toBeInTheDocument();
  });

  it("renders a notice record as plain text, not the raw-JSON 'unrecognized event' fallback (regression: kind 'unknown' dumped raw JSON with a misleading label for a client-synthesized status line — reported live 2026-09-09)", () => {
    useChatMessages.getState().record("s1", {
      id: "n1",
      role: "system",
      kind: "notice",
      text: "Stopped by user.",
      raw: { type: "chat_stopped", message: "Stopped by user." },
      createdAt: 0,
    });
    render(<ChatThread sessionId="s1" />);
    expect(screen.getByText("Stopped by user.")).toBeInTheDocument();
    expect(screen.queryByText(/unrecognized event/i)).not.toBeInTheDocument();
  });
});
