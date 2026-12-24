import { act, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { commitDrafts } from "@/lib/commitDrafts";
import { CommitBox } from "./CommitBox";
import { PUSH_ARM_DELAY_MS } from "./PushButton";

beforeEach(() => commitDrafts.clear());

describe("CommitBox", () => {
  it("disables the summary field, the description and the submit button when disabled", () => {
    render(<CommitBox draftKey="ws-1:/repo:" disabled onCommit={vi.fn()} />);
    expect(screen.getByPlaceholderText(/stage changes to commit/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add description" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /commit/i })).toBeDisabled();
  });

  it("explains why Commit is disabled", () => {
    const { rerender } = render(<CommitBox draftKey="ws-1:/repo:" disabled onCommit={vi.fn()} />);
    expect(screen.getByRole("button", { name: /commit/i })).toHaveAccessibleDescription("Stage changes to commit");
    rerender(<CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={vi.fn()} />);
    expect(screen.getByRole("button", { name: /commit/i })).toHaveAccessibleDescription("Write a commit summary");
    fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "Fix bug" } });
    expect(screen.getByRole("button", { name: /commit/i })).not.toHaveAttribute("aria-describedby");
  });

  it("keeps the submit button disabled until a summary is entered", () => {
    render(<CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={vi.fn()} />);
    const submit = screen.getByRole("button", { name: /commit/i });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "  " } });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "Fix bug" } });
    expect(submit).not.toBeDisabled();
  });

  it("submits with the trimmed summary and no body when the body is blank", async () => {
    const onCommit = vi.fn().mockResolvedValue(undefined);
    render(<CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={onCommit} />);
    const summaryInput = screen.getByLabelText("Commit summary") as HTMLInputElement;
    fireEvent.change(summaryInput, { target: { value: "  Fix bug  " } });
    fireEvent.click(screen.getByRole("button", { name: /commit/i }));
    expect(onCommit).toHaveBeenCalledWith("Fix bug", undefined);
    await waitFor(() => expect(summaryInput.value).toBe(""));
  });

  it("submits with both the summary and the trimmed body when provided", async () => {
    const onCommit = vi.fn().mockResolvedValue(undefined);
    render(<CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={onCommit} />);
    fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: "Add description" }));
    fireEvent.change(screen.getByPlaceholderText(/description/i), { target: { value: "  more detail  " } });
    fireEvent.click(screen.getByRole("button", { name: /commit/i }));
    expect(onCommit).toHaveBeenCalledWith("Fix bug", "more detail");
  });

  it("clears the fields after a successful commit", async () => {
    const onCommit = vi.fn().mockResolvedValue(undefined);
    render(<CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={onCommit} />);
    const summaryInput = screen.getByLabelText("Commit summary") as HTMLInputElement;
    fireEvent.change(summaryInput, { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: /commit/i }));
    await waitFor(() => expect(summaryInput.value).toBe(""));
  });

  it("keeps the entered fields when the commit fails", async () => {
    const onCommit = vi.fn().mockRejectedValue(new Error("boom"));
    render(<CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={onCommit} />);
    const summaryInput = screen.getByLabelText("Commit summary") as HTMLInputElement;
    fireEvent.change(summaryInput, { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: /commit/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /commit/i })).not.toBeDisabled());
    expect(summaryInput.value).toBe("Fix bug");
  });

  it("warns about files to commit that also have unstaged changes, without blocking the commit", () => {
    const { rerender } = render(<CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={vi.fn()} />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    rerender(<CommitBox draftKey="ws-1:/repo:" disabled={false} partlyStaged={["src/a.rs"]} onCommit={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("src/a.rs also has unstaged changes, which this commit leaves out.");

    rerender(<CommitBox draftKey="ws-1:/repo:" disabled={false} partlyStaged={["src/a.rs", "src/b.rs"]} onCommit={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("2 files to commit also have unstaged changes, which this commit leaves out.");
    fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "Fix bug" } });
    expect(screen.getByRole("button", { name: "Commit" })).toBeEnabled();
  });

  it("does not call onCommit when submitted with a blank summary", () => {
    const onCommit = vi.fn();
    render(<CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={onCommit} />);
    fireEvent.click(screen.getByRole("button", { name: /commit/i }));
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("says that a hidden description is still part of the commit", async () => {
    const onCommit = vi.fn().mockResolvedValue(undefined);
    render(<CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={onCommit} />);
    fireEvent.click(screen.getByRole("button", { name: "Add description" }));
    fireEvent.change(screen.getByLabelText("Commit body (optional)"), { target: { value: "why" } });
    fireEvent.click(screen.getByRole("button", { name: "Hide description" }));

    expect(screen.queryByLabelText("Commit body (optional)")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit description" })).toHaveAttribute("aria-expanded", "false");
    fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: "Commit" }));
    await waitFor(() => expect(onCommit).toHaveBeenCalledWith("Fix bug", "why"));
  });

  it("keeps a message that is being written when the bar goes away, until it is committed", async () => {
    const bar = <CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={vi.fn().mockResolvedValue(undefined)} />;
    const first = render(bar);
    fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "Fix bug" } });
    first.unmount();

    const second = render(bar);
    expect(screen.getByLabelText("Commit summary")).toHaveValue("Fix bug");
    fireEvent.click(screen.getByRole("button", { name: "Commit" }));
    await waitFor(() => expect(screen.getByLabelText("Commit summary")).toHaveValue(""));
    second.unmount();

    render(bar);
    expect(screen.getByLabelText("Commit summary")).toHaveValue("");
  });

  it("does not take the focus back when a commit ends after the user has moved on", async () => {
    let finish = () => {};
    const onCommit = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(
      <>
        <CommitBox draftKey="ws-1:/repo:" disabled={false} onCommit={onCommit} />
        <button>Elsewhere</button>
      </>,
    );
    fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: "Commit" }));
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    await act(async () => finish());
    expect(screen.getByLabelText("Commit summary")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
  });

  describe("push", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const waitUntilArmed = () => act(() => void vi.advanceTimersByTime(PUSH_ARM_DELAY_MS));

    const bar = (props: Partial<React.ComponentProps<typeof CommitBox>>) => (
      <CommitBox draftKey="ws-1:/repo:" disabled onCommit={vi.fn().mockResolvedValue(undefined)} onPush={vi.fn().mockResolvedValue(undefined)} {...props} />
    );

    it("takes the place of the commit form once nothing is staged and there are commits to push", () => {
      const { rerender } = render(bar({ disabled: false, unpushed: 2 }));
      expect(screen.queryByRole("button", { name: /push/i })).not.toBeInTheDocument();

      rerender(bar({ unpushed: 2 }));
      expect(screen.getByRole("button", { name: "Push 2 commits" })).toBeInTheDocument();
      expect(screen.queryByLabelText("Commit summary")).not.toBeInTheDocument();

      rerender(bar({ unpushed: 1 }));
      expect(screen.getByRole("button", { name: "Push 1 commit" })).toBeInTheDocument();
      rerender(bar({ unpushed: "unknown" }));
      expect(screen.getByRole("button", { name: "Push" })).toBeInTheDocument();
      rerender(bar({ unpushed: 0 }));
      expect(screen.getByLabelText("Commit summary")).toBeInTheDocument();
    });

    it("pushes on a click, once while it runs", async () => {
      let finish = () => {};
      const onPush = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
      render(bar({ unpushed: 2, onPush }));
      waitUntilArmed();
      expect(onPush).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Push 2 commits" }));
      expect(screen.getByRole("button", { name: "Pushing…" })).toBeDisabled();
      expect(onPush).toHaveBeenCalledTimes(1);
      await act(async () => finish());
      expect(screen.getByRole("button", { name: "Push 2 commits" })).toBeEnabled();
    });

    async function commitThenOfferPush(onPush: () => Promise<void>) {
      const { rerender } = render(bar({ disabled: false, onPush }));
      fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "Fix bug" } });
      screen.getByRole("button", { name: "Commit" }).focus();
      fireEvent.click(screen.getByRole("button", { name: "Commit" }));
      await act(async () => {});
      rerender(bar({ unpushed: 1, committedSummary: "Fix bug", onPush }));
    }

    it("does not take the second click of a double click on Commit for a push", async () => {
      const onPush = vi.fn().mockResolvedValue(undefined);
      await commitThenOfferPush(onPush);
      const push = screen.getByRole("button", { name: "Push 1 commit" });
      expect(push).toBeDisabled();
      fireEvent.click(push);
      expect(onPush).not.toHaveBeenCalled();

      waitUntilArmed();
      fireEvent.click(push);
      expect(onPush).toHaveBeenCalledTimes(1);
    });

    it("is disabled for a moment every time it appears, and when it is for another branch", () => {
      const { rerender } = render(bar({ unpushed: 1, branch: "main" }));
      const push = () => screen.getByRole("button", { name: "Push 1 commit" });
      expect(push()).toBeDisabled();
      waitUntilArmed();
      expect(push()).toBeEnabled();

      rerender(bar({ unpushed: 1, branch: "main", disabled: false }));
      rerender(bar({ unpushed: 1, branch: "main" }));
      expect(push()).toBeDisabled();
      waitUntilArmed();

      rerender(bar({ unpushed: 1, branch: "feature" }));
      expect(push()).toBeDisabled();
    });

    it("does not take a second Enter for a push, and says what was committed", async () => {
      const onPush = vi.fn().mockResolvedValue(undefined);
      await commitThenOfferPush(onPush);
      waitUntilArmed();
      vi.useRealTimers();

      expect(screen.getByRole("button", { name: "Push 1 commit" })).toBeEnabled();
      expect(screen.getByRole("status").parentElement).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      expect(onPush).not.toHaveBeenCalled();
      expect(screen.getByRole("status")).toHaveTextContent("Committed: Fix bug");
    });
  });
});
