import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChatMessageBubble } from "./ChatMessageBubble";
import type { ChatMessageRecord } from "@/lib/chatEvents";

const record = (overrides: Partial<ChatMessageRecord> = {}): ChatMessageRecord => ({
  id: "m1",
  role: "assistant",
  kind: "text",
  text: "hello",
  raw: {},
  createdAt: 0,
  ...overrides,
});

describe("ChatMessageBubble", () => {
  it("labels a user turn 'You'", () => {
    render(<ChatMessageBubble record={record({ role: "user" })} />);
    expect(screen.getByText("You")).toBeInTheDocument();
    expect(screen.getByText("hello")).toBeInTheDocument();
  });

  it("labels an assistant turn 'Claude'", () => {
    render(<ChatMessageBubble record={record({ role: "assistant" })} />);
    expect(screen.getByText("Claude")).toBeInTheDocument();
  });

  it("shows an empty-text placeholder rather than a blank bubble", () => {
    render(<ChatMessageBubble record={record({ text: undefined })} />);
    expect(screen.getByText("(empty)")).toBeInTheDocument();
  });

  it("renders a thinking record as a muted aside, unlabeled", () => {
    render(<ChatMessageBubble record={record({ kind: "thinking", text: "considering the options" })} />);
    expect(screen.getByText(/considering the options/)).toBeInTheDocument();
    expect(screen.queryByText("Claude")).not.toBeInTheDocument();
    expect(screen.queryByText("You")).not.toBeInTheDocument();
  });

  it("renders nothing for a thinking record with no text (a recognized-but-empty block)", () => {
    const { container } = render(<ChatMessageBubble record={record({ kind: "thinking", text: undefined })} />);
    expect(container).toBeEmptyDOMElement();
  });
});
