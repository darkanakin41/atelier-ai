import { screen, fireEvent, render, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { CommitBox } from "./CommitBox";

describe("CommitBox", () => {
  it("disables the summary and body fields, and the submit button, when disabled", () => {
    render(<CommitBox disabled onCommit={vi.fn()} />);
    expect(screen.getByPlaceholderText(/stage changes to commit/i)).toBeDisabled();
    expect(screen.getByPlaceholderText(/description/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: /commit/i })).toBeDisabled();
  });

  it("explains why Commit is disabled", () => {
    const { rerender } = render(<CommitBox disabled onCommit={vi.fn()} />);
    expect(screen.getByRole("button", { name: /commit/i })).toHaveAccessibleDescription("Stage changes to commit");
    rerender(<CommitBox disabled={false} onCommit={vi.fn()} />);
    expect(screen.getByRole("button", { name: /commit/i })).toHaveAccessibleDescription("Write a commit summary");
    fireEvent.change(screen.getByPlaceholderText(/^summary$/i), { target: { value: "Fix bug" } });
    expect(screen.getByRole("button", { name: /commit/i })).not.toHaveAttribute("aria-describedby");
  });

  it("keeps the submit button disabled until a summary is entered", () => {
    render(<CommitBox disabled={false} onCommit={vi.fn()} />);
    const submit = screen.getByRole("button", { name: /commit/i });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText(/^summary$/i), { target: { value: "  " } });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText(/^summary$/i), { target: { value: "Fix bug" } });
    expect(submit).not.toBeDisabled();
  });

  it("submits with the trimmed summary and no body when the body is blank", async () => {
    const onCommit = vi.fn().mockResolvedValue(undefined);
    render(<CommitBox disabled={false} onCommit={onCommit} />);
    const summaryInput = screen.getByPlaceholderText(/^summary$/i) as HTMLInputElement;
    fireEvent.change(summaryInput, { target: { value: "  Fix bug  " } });
    fireEvent.click(screen.getByRole("button", { name: /commit/i }));
    expect(onCommit).toHaveBeenCalledWith("Fix bug", undefined);
    await waitFor(() => expect(summaryInput.value).toBe(""));
  });

  it("submits with both the summary and the trimmed body when provided", async () => {
    const onCommit = vi.fn().mockResolvedValue(undefined);
    render(<CommitBox disabled={false} onCommit={onCommit} />);
    fireEvent.change(screen.getByPlaceholderText(/^summary$/i), { target: { value: "Fix bug" } });
    fireEvent.change(screen.getByPlaceholderText(/description/i), { target: { value: "  more detail  " } });
    fireEvent.click(screen.getByRole("button", { name: /commit/i }));
    expect(onCommit).toHaveBeenCalledWith("Fix bug", "more detail");
  });

  it("clears the fields after a successful commit", async () => {
    const onCommit = vi.fn().mockResolvedValue(undefined);
    render(<CommitBox disabled={false} onCommit={onCommit} />);
    const summaryInput = screen.getByPlaceholderText(/^summary$/i) as HTMLInputElement;
    fireEvent.change(summaryInput, { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: /commit/i }));
    await waitFor(() => expect(summaryInput.value).toBe(""));
  });

  it("keeps the entered fields when the commit fails", async () => {
    const onCommit = vi.fn().mockRejectedValue(new Error("boom"));
    render(<CommitBox disabled={false} onCommit={onCommit} />);
    const summaryInput = screen.getByPlaceholderText(/^summary$/i) as HTMLInputElement;
    fireEvent.change(summaryInput, { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: /commit/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /commit/i })).not.toBeDisabled());
    expect(summaryInput.value).toBe("Fix bug");
  });

  it("warns about files to commit that also have unstaged changes, without blocking the commit", () => {
    const { rerender } = render(<CommitBox disabled={false} onCommit={vi.fn()} />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    rerender(<CommitBox disabled={false} partlyStaged={["src/a.rs"]} onCommit={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("src/a.rs also has unstaged changes, which this commit leaves out.");

    rerender(<CommitBox disabled={false} partlyStaged={["src/a.rs", "src/b.rs"]} onCommit={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("2 files to commit also have unstaged changes, which this commit leaves out.");
    fireEvent.change(screen.getByPlaceholderText(/^summary$/i), { target: { value: "Fix bug" } });
    expect(screen.getByRole("button", { name: "Commit" })).toBeEnabled();
  });

  it("does not call onCommit when submitted with a blank summary", () => {
    const onCommit = vi.fn();
    render(<CommitBox disabled={false} onCommit={onCommit} />);
    fireEvent.click(screen.getByRole("button", { name: /commit/i }));
    expect(onCommit).not.toHaveBeenCalled();
  });
});
