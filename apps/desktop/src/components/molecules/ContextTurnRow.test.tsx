import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { ContextTurnRow } from "./ContextTurnRow";

describe("ContextTurnRow", () => {
  it("renders the role label and text", () => {
    render(<ContextTurnRow role="user" text="Fix the bug" />);
    expect(screen.getByText("user")).toBeInTheDocument();
    expect(screen.getByText("Fix the bug")).toBeInTheDocument();
  });

  it("applies the known style for user and assistant roles", () => {
    const { rerender } = render(<ContextTurnRow role="user" text="hi" />);
    expect(screen.getByText("user")).toHaveClass("text-sky");

    rerender(<ContextTurnRow role="assistant" text="hi" />);
    expect(screen.getByText("assistant")).toHaveClass("text-signal-amber");
  });

  it("falls back to a muted style for an unknown role", () => {
    render(<ContextTurnRow role="system" text="hi" />);
    expect(screen.getByText("system")).toHaveClass("text-subtle-foreground");
  });
});
