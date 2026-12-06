import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { GitStatusChip, gitStatusCode } from "./GitStatusChip";

describe("gitStatusCode", () => {
  it("passes porcelain codes through, uppercased", () => {
    expect(gitStatusCode("m")).toBe("M");
    expect(gitStatusCode("A")).toBe("A");
    expect(gitStatusCode("??")).toBe("?");
  });

  it.each([
    ["modified", "M"],
    ["added", "A"],
    ["new", "A"],
    ["untracked", "?"],
    ["deleted", "D"],
    ["removed", "D"],
    ["renamed", "R"],
    ["copied", "C"],
    ["typechange", "T"],
    ["conflicted", "U"],
    ["Conflict", "U"],
  ])("maps the word %s to %s", (word, code) => {
    expect(gitStatusCode(word)).toBe(code);
  });

  it("falls back to the first letter for unknown words and ? for empty input", () => {
    expect(gitStatusCode("staged")).toBe("S");
    expect(gitStatusCode("")).toBe("?");
  });
});

describe("GitStatusChip", () => {
  it("renders the status letter", () => {
    render(<GitStatusChip status="M" />);
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("renders a letter for a word status instead of the whole word", () => {
    render(<GitStatusChip status="modified" />);
    expect(screen.getByText("M")).toBeInTheDocument();
    expect(screen.queryByText("modified")).not.toBeInTheDocument();
  });

  it("exposes the full status word to assistive tech", () => {
    render(<GitStatusChip status="modified" />);
    expect(screen.getByLabelText("modified")).toBeInTheDocument();
  });

  it("sits on the 24px target minimum", () => {
    render(<GitStatusChip status="M" />);
    expect(screen.getByText("M")).toHaveClass("size-6");
  });

  it("uses the pulse color for added files", () => {
    render(<GitStatusChip status="A" />);
    expect(screen.getByText("A")).toHaveStyle({ color: "var(--pulse)" });
  });

  it("uses the destructive color for deleted files", () => {
    render(<GitStatusChip status="D" />);
    expect(screen.getByText("D")).toHaveStyle({ color: "var(--destructive)" });
  });

  it("uses the muted color for untracked files", () => {
    render(<GitStatusChip status="?" />);
    expect(screen.getByText("?")).toHaveStyle({ color: "var(--muted-foreground)" });
  });

  it("falls back to the primary accent color for other statuses", () => {
    render(<GitStatusChip status="R" />);
    expect(screen.getByText("R")).toHaveStyle({ color: "var(--primary)" });
  });

  it("tints the background with a color-mix of the status color", () => {
    render(<GitStatusChip status="M" />);
    expect(screen.getByText("M")).toHaveStyle({
      backgroundColor: "color-mix(in srgb, var(--primary) 16%, transparent)",
    });
  });

  it("applies a passed className", () => {
    render(<GitStatusChip status="M" className="custom-class" />);
    expect(screen.getByText("M")).toHaveClass("custom-class");
  });
});
