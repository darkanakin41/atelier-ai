import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ToolCallCard } from "./ToolCallCard";
import type { ChatMessageRecord } from "@/lib/chatEvents";

const toolUse = (overrides: Partial<ChatMessageRecord> = {}): ChatMessageRecord => ({
  id: "t1",
  role: "assistant",
  kind: "tool_use",
  toolUseId: "t1",
  toolName: "Bash",
  toolInput: { command: "pnpm test" },
  raw: {},
  createdAt: 0,
  ...overrides,
});

const toolResult = (overrides: Partial<ChatMessageRecord> = {}): ChatMessageRecord => ({
  id: "r1",
  role: "user",
  kind: "tool_result",
  toolUseId: "t1",
  text: "3 passed",
  isError: false,
  raw: {},
  createdAt: 0,
  ...overrides,
});

describe("ToolCallCard", () => {
  it("shows the tool name and extracted target, collapsed by default", () => {
    render(<ToolCallCard toolUse={toolUse()} />);
    expect(screen.getByText("Bash")).toBeInTheDocument();
    expect(screen.getByText("pnpm test")).toBeInTheDocument();
    expect(screen.queryByText(/"command"/)).not.toBeInTheDocument();
  });

  it("shows a running indicator when no result has arrived yet", () => {
    render(<ToolCallCard toolUse={toolUse()} />);
    expect(screen.getByText("running…")).toBeInTheDocument();
  });

  it("shows neither running nor error once a successful result arrives", () => {
    render(<ToolCallCard toolUse={toolUse()} result={toolResult()} />);
    expect(screen.queryByText("running…")).not.toBeInTheDocument();
    expect(screen.queryByText("error")).not.toBeInTheDocument();
  });

  it("flags an errored result", () => {
    render(<ToolCallCard toolUse={toolUse()} result={toolResult({ isError: true, text: "boom" })} />);
    expect(screen.getByText("error")).toBeInTheDocument();
  });

  it("expands to show the tool input and result on click, and collapses again on a second click", () => {
    render(<ToolCallCard toolUse={toolUse()} result={toolResult()} />);
    const header = screen.getByRole("button");
    expect(screen.queryByText(/"command"/)).not.toBeInTheDocument();

    fireEvent.click(header);
    expect(screen.getByText(/"command"/)).toBeInTheDocument();
    expect(screen.getByText("3 passed")).toBeInTheDocument();

    fireEvent.click(header);
    expect(screen.queryByText(/"command"/)).not.toBeInTheDocument();
  });

  it("falls back to a bare '?' glyph and no target line when the tool name/input shape isn't recognized", () => {
    render(<ToolCallCard toolUse={toolUse({ toolName: undefined, toolInput: { unrecognized: true } })} />);
    expect(screen.getByText("?")).toBeInTheDocument();
    expect(screen.getByText("Tool")).toBeInTheDocument();
  });
});
