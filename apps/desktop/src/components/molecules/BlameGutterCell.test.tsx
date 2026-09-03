import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BlameGutterCell } from "./BlameGutterCell";
import type { BlameLine } from "@/lib/gitBlame";

const BLAME: BlameLine = { line: 1, commitHash: "abcdef1234567890", author: "Alice", date: "2024-03-05T12:00:00+00:00" };

describe("BlameGutterCell", () => {
  it("renders the date and author for a known line", () => {
    render(<BlameGutterCell blame={BLAME} loading={false} onSelectCommit={vi.fn()} />);
    expect(screen.getByRole("button")).toHaveTextContent("2024-03-05 Alice");
  });

  it("shows a loading placeholder when blame is still fetching", () => {
    render(<BlameGutterCell blame={undefined} loading onSelectCommit={vi.fn()} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("…")).toBeInTheDocument();
  });

  it("renders an empty cell for a line with no blame data", () => {
    render(<BlameGutterCell blame={undefined} loading={false} onSelectCommit={vi.fn()} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText("…")).not.toBeInTheDocument();
  });

  it("calls onSelectCommit with the commit hash when clicked", async () => {
    const onSelectCommit = vi.fn();
    render(<BlameGutterCell blame={BLAME} loading={false} onSelectCommit={onSelectCommit} />);
    await userEvent.click(screen.getByRole("button"));
    expect(onSelectCommit).toHaveBeenCalledWith("abcdef1234567890");
  });

  it("includes the author, date and full hash in the title tooltip", () => {
    render(<BlameGutterCell blame={BLAME} loading={false} onSelectCommit={vi.fn()} />);
    const button = screen.getByRole("button");
    expect(button.title).toContain("Alice");
    expect(button.title).toContain("abcdef1234567890");
  });
});
