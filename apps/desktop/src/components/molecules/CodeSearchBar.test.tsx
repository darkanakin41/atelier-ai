import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { CodeSearchBar } from "./CodeSearchBar";

const DEFAULT_PROPS = {
  query: "",
  onQueryChange: vi.fn(),
  matchCount: 0,
  currentIndex: 0,
  status: "ok" as const,
  onNext: vi.fn(),
  onPrev: vi.fn(),
  onClose: vi.fn(),
  caseSensitive: false,
  onCaseSensitiveChange: vi.fn(),
  regex: false,
  onRegexChange: vi.fn(),
};

describe("CodeSearchBar", () => {
  it("focuses the input on mount", () => {
    render(<CodeSearchBar {...DEFAULT_PROPS} />);
    expect(screen.getByLabelText("Find in file")).toHaveFocus();
  });

  it("calls onQueryChange as the user types", async () => {
    const onQueryChange = vi.fn();
    render(<CodeSearchBar {...DEFAULT_PROPS} onQueryChange={onQueryChange} />);
    await userEvent.type(screen.getByLabelText("Find in file"), "foo");
    expect(onQueryChange).toHaveBeenCalledTimes(3);
    expect(onQueryChange).toHaveBeenLastCalledWith("o");
  });

  it("shows no match count when the query is empty", () => {
    render(<CodeSearchBar {...DEFAULT_PROPS} />);
    expect(screen.queryByText(/\d+\/\d+/)).not.toBeInTheDocument();
  });

  it("shows 0/0 when there is a query but no matches", () => {
    render(<CodeSearchBar {...DEFAULT_PROPS} query="xyz" matchCount={0} />);
    expect(screen.getByText("0/0")).toBeInTheDocument();
  });

  it("shows the current match position out of the total", () => {
    render(<CodeSearchBar {...DEFAULT_PROPS} query="foo" matchCount={5} currentIndex={2} />);
    expect(screen.getByText("3/5")).toBeInTheDocument();
  });

  it("shows a timed-out message instead of a match count when the search timed out", () => {
    render(<CodeSearchBar {...DEFAULT_PROPS} query="(a+)+$" matchCount={0} status="timeout" />);
    expect(screen.getByText("search timed out")).toBeInTheDocument();
    expect(screen.queryByText("0/0")).not.toBeInTheDocument();
  });

  it("shows a failed message instead of a match count when the search failed", () => {
    render(<CodeSearchBar {...DEFAULT_PROPS} query="foo" matchCount={0} status="failed" />);
    expect(screen.getByText("search failed")).toBeInTheDocument();
  });

  it("calls onNext when Enter is pressed in the input", async () => {
    const onNext = vi.fn();
    render(<CodeSearchBar {...DEFAULT_PROPS} onNext={onNext} />);
    await userEvent.type(screen.getByLabelText("Find in file"), "{Enter}");
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("calls onPrev when Shift+Enter is pressed in the input", async () => {
    const onPrev = vi.fn();
    render(<CodeSearchBar {...DEFAULT_PROPS} onPrev={onPrev} />);
    await userEvent.type(screen.getByLabelText("Find in file"), "{Shift>}{Enter}{/Shift}");
    expect(onPrev).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when Escape is pressed in the input", async () => {
    const onClose = vi.fn();
    render(<CodeSearchBar {...DEFAULT_PROPS} onClose={onClose} />);
    await userEvent.type(screen.getByLabelText("Find in file"), "{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onNext/onPrev when the chevron buttons are clicked", async () => {
    const onNext = vi.fn();
    const onPrev = vi.fn();
    render(<CodeSearchBar {...DEFAULT_PROPS} matchCount={2} onNext={onNext} onPrev={onPrev} />);
    await userEvent.click(screen.getByRole("button", { name: "Next match" }));
    await userEvent.click(screen.getByRole("button", { name: "Previous match" }));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrev).toHaveBeenCalledTimes(1);
  });

  it("disables the chevron buttons when there are no matches", () => {
    render(<CodeSearchBar {...DEFAULT_PROPS} matchCount={0} />);
    expect(screen.getByRole("button", { name: "Next match" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Previous match" })).toBeDisabled();
  });

  it("calls onClose when the close button is clicked", async () => {
    const onClose = vi.fn();
    render(<CodeSearchBar {...DEFAULT_PROPS} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("toggles case sensitivity when the Match case button is clicked", async () => {
    const onCaseSensitiveChange = vi.fn();
    render(<CodeSearchBar {...DEFAULT_PROPS} caseSensitive={false} onCaseSensitiveChange={onCaseSensitiveChange} />);
    const btn = screen.getByRole("button", { name: "Match case" });
    expect(btn).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(btn);
    expect(onCaseSensitiveChange).toHaveBeenCalledWith(true);
  });

  it("reflects an active case-sensitive state", () => {
    render(<CodeSearchBar {...DEFAULT_PROPS} caseSensitive />);
    expect(screen.getByRole("button", { name: "Match case" })).toHaveAttribute("aria-pressed", "true");
  });

  it("toggles regex mode when the Use regular expression button is clicked", async () => {
    const onRegexChange = vi.fn();
    render(<CodeSearchBar {...DEFAULT_PROPS} regex={false} onRegexChange={onRegexChange} />);
    const btn = screen.getByRole("button", { name: "Use regular expression" });
    expect(btn).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(btn);
    expect(onRegexChange).toHaveBeenCalledWith(true);
  });

  it("reflects an active regex state", () => {
    render(<CodeSearchBar {...DEFAULT_PROPS} regex />);
    expect(screen.getByRole("button", { name: "Use regular expression" })).toHaveAttribute("aria-pressed", "true");
  });
});
